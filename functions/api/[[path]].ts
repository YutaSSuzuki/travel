import { z } from 'zod';
import { actualSchema, canEdit, documentSchema, emailSchema, emptyDocument, idSchema, proposalInputSchema, tripCreateSchema } from '../../shared/model.ts';
import type { Candidate, Document, History, Proposal, ProposalInput, Role, Trip, TripItem } from '../../shared/model.ts';
import { buildCandidates } from '../../shared/schedule.ts';
import { authConfig, authenticate, startDemo, stopDemo } from '../../server/auth.ts';
import type { Env } from '../../server/auth.ts';
import { aiRecommendations, sendInvitation } from '../../server/integrations.ts';
import { undoChange } from '../../server/undo.ts';

class ApiError extends Error {
  constructor(public status: number, message: string, public payload: object = {}) { super(message); }
}
const versionSchema = z.number().int().positive();
const memberRole = z.enum(['viewer', 'editor']);
const readTripSql = `SELECT t.id, t.title, t.zone, t.version, t.document, m.role FROM trips t
  JOIN members m ON m.trip_id = t.id AND m.email = ? WHERE t.id = ?`;
const json = (value: unknown, status = 200) => Response.json(value, {
  status,
  headers: { 'Cache-Control': 'private, no-store, max-age=0', 'Vary': 'Authorization', 'X-Content-Type-Options': 'nosniff' },
});
const forbidden = () => new ApiError(403, 'この操作に必要な権限がありません。');
const conflict = () => new ApiError(409, '旅程が更新されています。最新版を確認してからやり直してください。');

async function body<T>(request: Request, schema: z.ZodType<T>) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new ApiError(415, 'JSON が必要です。');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, '入力データがありません。');
  const decoder = new TextDecoder();
  let size = 0;
  let raw = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > 350_000) {
      await reader.cancel();
      throw new ApiError(413, '入力の容量を超えました。');
    }
    raw += decoder.decode(chunk.value, { stream: true });
  }
  let data: unknown;
  try { data = JSON.parse(raw + decoder.decode()); } catch { throw new ApiError(400, '正しい JSON を入力してください。'); }
  const result = schema.safeParse(data);
  if (!result.success) throw new ApiError(400, result.error.issues[0].message);
  return result.data;
}

type TripRow = Omit<Trip, 'document'> & { document: string };
type HistoryRow = Omit<History, 'undoTarget' | 'before' | 'after'> & { undo_target: number | null; before_doc: string; after_doc: string };
const historyItem = ({ undo_target, before_doc, after_doc, ...row }: HistoryRow): History => ({
  ...row, undoTarget: undo_target, before: JSON.parse(before_doc), after: JSON.parse(after_doc),
});

async function tripFor(db: D1Database, email: string, id: string): Promise<Trip> {
  const row = await db.prepare(readTripSql).bind(email, id).first<TripRow>();
  if (!row) throw new ApiError(404, 'この旅行を表示できません。招待されたメールアドレスを確認してください。');
  return { ...row, document: JSON.parse(row.document) };
}

function requireEditor(role: Role) {
  if (!canEdit(role)) throw forbidden();
}

async function save(env: Env, trip: Trip, actor: string, version: number, document: Document, kind: History['kind'], undoTarget: number | null = null) {
  if (trip.version !== version) throw conflict();
  const valid = documentSchema.safeParse(document);
  if (!valid.success) throw new ApiError(400, valid.error.issues[0].message);
  const written = await env.DB.prepare(`UPDATE trips SET document = ?, version = version + 1, actor = ?, kind = ?, undo_target = ?
    WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM members WHERE trip_id = trips.id AND email = ?
    AND (role = 'organizer' OR (? != 'undo' AND role = 'editor')))
    RETURNING version`)
    .bind(JSON.stringify(valid.data), actor, kind, undoTarget, trip.id, version, actor, kind).first('version');
  if (written === null) {
    const latest = await tripFor(env.DB, actor, trip.id);
    if (kind === 'undo' ? latest.role !== 'organizer' : !canEdit(latest.role)) throw forbidden();
    throw conflict();
  }
  return { ...trip, document: valid.data, version: version + 1 };
}

async function generate(env: Env, trip: Trip, email: string, input: ProposalInput): Promise<Proposal> {
  requireEditor(trip.role);
  const now = new Date().toISOString();
  const ai = input.mode === 'ai'
    ? await aiRecommendations(env, email, input.prompt!, trip.document.recommendations.filter(({ near }) => near === input.anchorId))
    : { ids: [] as string[], message: undefined };
  const analysis = ai.message
    ? { candidates: [], issues: [ai.message], unconfirmed: [] }
    : buildCandidates(trip.document, input, now, trip.zone, ai.ids);
  const id = analysis.candidates.length ? crypto.randomUUID() : null;
  if (id) {
    const created = Date.now();
    const result = await env.DB.prepare(`INSERT INTO proposals (id, trip_id, version, input, candidates, created_at)
      SELECT ?, t.id, t.version, ?, ?, ? FROM trips t JOIN members m ON m.trip_id = t.id
      WHERE t.id = ? AND t.version = ? AND m.email = ? AND m.role IN ('organizer', 'editor') RETURNING id`)
      .bind(id, JSON.stringify(input), JSON.stringify(analysis.candidates), created, trip.id, trip.version, email).first('id');
    if (result === null) {
      const latest = await tripFor(env.DB, email, trip.id);
      requireEditor(latest.role);
      throw conflict();
    }
    await env.DB.prepare('DELETE FROM proposals WHERE trip_id = ? AND created_at < ?').bind(trip.id, created - 86_400_000).run();
  }
  return { id, baseVersion: trip.version, ...analysis };
}

async function listOrCreate(request: Request, env: Env, email: string) {
  if (request.method === 'GET') {
    const list = await env.DB.prepare(`SELECT t.id, t.title, t.zone, m.role FROM members m
      JOIN trips t ON t.id = m.trip_id WHERE m.email = ? ORDER BY t.title`).bind(email).all<TripItem>();
    return json({ trips: list.results });
  }
  if (request.method === 'POST') {
    const fields = await body(request, tripCreateSchema);
    const id = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO trips (id, title, zone, document, actor) VALUES (?, ?, ?, ?, ?)')
        .bind(id, fields.title, fields.zone, JSON.stringify(emptyDocument), email),
      env.DB.prepare("INSERT INTO members VALUES (?, ?, 'organizer')").bind(id, email),
    ]);
    return json({ id, ...fields, role: 'organizer', version: 1, document: emptyDocument }, 201);
  }
  throw new ApiError(405, 'この操作を利用できません。');
}

async function manageMembers(request: Request, env: Env, email: string, trip: Trip) {
  if (trip.role !== 'organizer') throw forbidden();
  const isOrganizer = "EXISTS (SELECT 1 FROM members WHERE trip_id = ? AND email = ? AND role = 'organizer')";
  if (request.method === 'GET') {
    const records = await env.DB.prepare(`SELECT email, role FROM members WHERE trip_id = ? AND ${isOrganizer} ORDER BY role, email`)
      .bind(trip.id, trip.id, email).all<{ email: string; role: Role }>();
    return json({ members: records.results, emailEnabled: Boolean(env.INVITE_RESEND_KEY && env.INVITE_FROM && env.SITE_ORIGIN) });
  }
  if (request.method === 'POST') {
    const member = await body(request, z.object({ email: emailSchema, role: memberRole, notify: z.boolean().default(true) }));
    if (member.email === email) throw new ApiError(400, '幹事の権限は変更できません。');
    const saved = await env.DB.prepare(`INSERT INTO members (trip_id, email, role) SELECT ?, ?, ? WHERE ${isOrganizer}
      ON CONFLICT(trip_id, email) DO UPDATE SET role = excluded.role WHERE role != 'organizer' RETURNING email`)
      .bind(trip.id, member.email, member.role, trip.id, email).first('email');
    if (!saved) throw forbidden();
    const delivery = member.notify ? await sendInvitation(env, trip.id, member.email) : 'not_requested';
    return json({ delivery });
  }
  if (request.method === 'DELETE') {
    const member = await body(request, z.object({ email: emailSchema }));
    await env.DB.prepare(`DELETE FROM members WHERE trip_id = ? AND email = ? AND role != 'organizer' AND ${isOrganizer}`)
      .bind(trip.id, member.email, trip.id, email).run();
    return json({ ok: true });
  }
  throw new ApiError(405, 'この操作を利用できません。');
}

async function handleTrip(request: Request, env: Env, email: string, trip: Trip, parts: string[]) {
  const [resource, operation] = parts;
  const method = request.method;
  if (!parts.length && method === 'GET') return json(trip);
  if (!parts.length && method === 'PUT') {
    requireEditor(trip.role);
    const { version, activities, recommendations } = await body(request, z.object({
      version: versionSchema, activities: documentSchema.shape.activities, recommendations: documentSchema.shape.recommendations,
    }));
    return json(await save(env, trip, email, version, { activities, recommendations, actuals: trip.document.actuals }, 'edit'));
  }
  if (resource === 'members' && parts.length === 1) return manageMembers(request, env, email, trip);
  if (resource === 'actuals' && parts.length === 1 && method === 'POST') {
    requireEditor(trip.role);
    const { version, activityId, status, at } = await body(request, actualSchema.extend({ version: versionSchema, activityId: idSchema }));
    if (version !== trip.version) throw conflict();
    const item = trip.document.activities.find(({ id }) => id === activityId);
    if (!item || (item.fixed && status === 'skipped')) throw new ApiError(400, 'この予定に指定の実績を登録できません。');
    if (Date.parse(at) > Date.now() + 60_000) throw new ApiError(400, '未来の実績は登録できません。');
    const previous = trip.document.actuals[activityId];
    if (previous?.finished || previous?.skipped || (status === 'arrived' && previous?.arrived)) {
      throw new ApiError(400, '同じ予定に実績が記録されています。修正は幹事による履歴の取り消しを利用してください。');
    }
    const updated = await save(env, trip, email, version, {
      ...trip.document, actuals: { ...trip.document.actuals, [activityId]: { ...previous, [status]: at } },
    }, 'actual');
    try {
      const proposal = await generate(env, updated, email, { anchorId: activityId, mode: 'actual' });
      return json({ trip: updated, proposal });
    } catch (error) {
      if (error instanceof ApiError && error.status !== 409) throw error;
      return json({ trip: updated, proposal: {
        id: null, baseVersion: updated.version, candidates: [], unconfirmed: [],
        issues: ['実績を保存しました。修正案を表示するには、最新版を開いてから「記録済みの実績で再計算」を選んでください。'],
      } });
    }
  }
  if (resource === 'proposals' && parts.length === 1 && method === 'POST') {
    requireEditor(trip.role);
    const { version, input } = await body(request, z.object({ version: versionSchema, input: proposalInputSchema }));
    if (version !== trip.version) throw conflict();
    return json(await generate(env, trip, email, input));
  }
  if (resource === 'proposals' && parts.length === 2 && method === 'POST' && idSchema.safeParse(operation).success) {
    requireEditor(trip.role);
    const { index } = await body(request, z.object({ index: z.number().int().min(0).max(19) }));
    const record = await env.DB.prepare(`SELECT p.version, p.candidates, p.input FROM proposals p JOIN members m ON p.trip_id = m.trip_id
      WHERE p.trip_id = ? AND p.id = ? AND p.created_at >= ? AND m.email = ? AND m.role IN ('organizer', 'editor')`)
      .bind(trip.id, operation, Date.now() - 86_400_000, email)
      .first<{ version: number; candidates: string; input: string }>();
    if (!record) throw new ApiError(404, '修正案の有効期限が切れたか、利用できません。再計算してください。');
    async function regenerate(latest: Trip) {
      const proposal = await generate(env, latest, email, JSON.parse(record!.input));
      return json({ error: '旅程が更新されたため、最新版から再計算しました。内容を確認してから採用してください。', trip: latest, proposal }, 409);
    }
    if (trip.version !== record.version) return regenerate(trip);
    const candidate = (JSON.parse(record.candidates) as Candidate[])[index];
    if (!candidate) throw new ApiError(400, '修正案が見つかりません。');
    try {
      return json(await save(env, trip, email, record.version, candidate.document, 'proposal'));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
      return regenerate(await tripFor(env.DB, email, trip.id));
    }
  }
  if (resource === 'history' && parts.length === 1 && method === 'GET') {
    const url = new URL(request.url);
    const before = Number(url.searchParams.get('before') ?? '2147483647');
    if (!versionSchema.safeParse(before).success) throw new ApiError(400, '履歴の指定が不正です。');
    const rows = await env.DB.prepare(`SELECT h.* FROM history h JOIN members m ON h.trip_id = m.trip_id
      WHERE h.trip_id = ? AND m.email = ? AND version < ? ORDER BY version DESC LIMIT 11`).bind(trip.id, email, before).all<HistoryRow>();
    const undone = await env.DB.prepare(`SELECT h.undo_target FROM history h JOIN members m ON h.trip_id = m.trip_id
      WHERE h.trip_id = ? AND m.email = ? AND h.undo_target IS NOT NULL`).bind(trip.id, email).all<{ undo_target: number }>();
    return json({ items: rows.results.slice(0, 10).map(historyItem), next: rows.results.length > 10 ? rows.results[9].version : null,
      undone: undone.results.map(({ undo_target }) => undo_target) });
  }
  if (resource === 'undo' && parts.length === 1 && method === 'POST') {
    if (trip.role !== 'organizer') throw forbidden();
    const { version, target } = await body(request, z.object({ version: versionSchema, target: versionSchema }));
    if (trip.version !== version) throw conflict();
    const row = await env.DB.prepare(`SELECT h.* FROM history h JOIN members m ON h.trip_id = m.trip_id
      WHERE h.trip_id = ? AND h.version = ? AND h.kind != 'undo' AND m.email = ? AND m.role = 'organizer'
      AND NOT EXISTS (SELECT 1 FROM history undone WHERE undone.trip_id = h.trip_id AND undone.undo_target = h.version)`)
      .bind(trip.id, target, email).first<HistoryRow>();
    if (!row) throw new ApiError(409, 'この変更はすでに取り消されたか、取り消せません。');
    const item = historyItem(row);
    let document: Document;
    try { document = undoChange(item.before, item.after, trip.document); }
    catch (error) { throw new ApiError(409, (error as Error).message); }
    return json(await save(env, trip, email, version, document, 'undo', target));
  }
  throw new ApiError(404, '該当する操作を利用できません。');
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const path = new URL(request.url).pathname.split('/').filter(Boolean).slice(1);
    const key = path.join('/');
    if (key === 'auth/config' && request.method === 'GET') return json(authConfig(request, env));
    if (key === 'auth/demo' && request.method === 'POST') {
      const { email } = await body(request, z.object({ email: emailSchema }));
      const session = await startDemo(request, env, email);
      if (!session) throw forbidden();
      return json(session);
    }
    if (key === 'auth/demo' && request.method === 'DELETE') {
      await stopDemo(request, env);
      return json({ ok: true });
    }
    const email = await authenticate(request, env);
    if (!email) throw new ApiError(401, 'ログインしてください。');
    if (key === 'auth/me' && request.method === 'GET') return json({ email });
    if (key === 'trips') return await listOrCreate(request, env, email);
    if (path[0] === 'trips' && idSchema.safeParse(path[1]).success) {
      return await handleTrip(request, env, email, await tripFor(env.DB, email, path[1]), path.slice(2));
    }
    throw new ApiError(404, '該当する操作を利用できません。');
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message, ...error.payload }, error.status);
    console.error('Trip API internal failure', error instanceof Error ? error.name : 'Unknown error');
    return json({ error: '処理に失敗しました。少し待ってからもう一度お試しください。' }, 500);
  }
};
