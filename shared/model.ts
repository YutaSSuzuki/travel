import { DateTime, IANAZone } from 'luxon';
import { z } from 'zod';

export const roles = ['organizer', 'editor', 'viewer'] as const;
export type Role = (typeof roles)[number];
export const roleLabel: Record<Role, string> = { organizer: '幹事', editor: '編集者', viewer: '閲覧者' };
export const canEdit = (role: Role) => role === 'organizer' || role === 'editor';

export const categories = ['sightseeing', 'meal', 'stay', 'transit'] as const;
export const categoryLabel = { sightseeing: '観光', meal: '食事', stay: '宿泊', transit: '移動' };
export const statusLabel = { arrived: '到着', finished: '完了', skipped: 'スキップ' };
export const idSchema = z.uuid();
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
const title = z.string().trim().min(1).max(100);
const detail = z.string().trim().max(100);
const time = z.iso.datetime();
export const minutes = z.number().int().min(0).max(1440);
const windows = z.array(z.object({ open: time, close: time }).refine(
  (window) => Date.parse(window.close) > Date.parse(window.open), '営業時間の終了は開始より後にしてください',
)).max(20);
const tripFields = { title, zone: z.string().max(80).refine(IANAZone.isValidZone, 'IANA タイムゾーンを入力してください') };
export const tripCreateSchema = z.object(tripFields);

export const activitySchema = z.object({
  id: idSchema,
  title,
  place: detail,
  category: z.enum(categories),
  start: time,
  end: time,
  fixed: z.boolean(),
  priority: z.number().int().min(1).max(5),
  shorten: z.boolean(),
  skippable: z.boolean(),
  minStay: minutes,
  travel: minutes.nullable(),
  buffer: minutes.nullable(),
  connections: z.array(z.object({ from: idSchema, travel: minutes, buffer: minutes })).max(20).optional(),
  hours: windows,
  boarding: z.object({
    mode: z.enum(['train', 'bus']),
    stop: detail,
    line: detail,
    direction: detail,
    platform: detail,
  }).nullable(),
  recommendationId: idSchema.optional(),
}).superRefine((activity, ctx) => {
  const duration = (Date.parse(activity.end) - Date.parse(activity.start)) / 60_000;
  if (duration <= 0 || duration < activity.minStay) {
    ctx.addIssue({ code: 'custom', path: ['end'], message: '終了は開始より後で、最小滞在時間以上になるようにしてください' });
  }
  if (activity.connections && (activity.connections.some(({ from }) => from === activity.id)
    || new Set(activity.connections.map(({ from }) => from)).size !== activity.connections.length)) {
    ctx.addIssue({ code: 'custom', path: ['connections'], message: '代替の出発元は予定ごとに一つ指定してください' });
  }
  if (activity.boarding && (activity.category !== 'transit' || !activity.fixed)) {
    ctx.addIssue({ code: 'custom', path: ['boarding'], message: '乗車情報がある予定は時刻固定の移動にしてください' });
  }
});

export const recommendationKinds = ['meal', 'sightseeing'] as const;
export const recommendationLabel = { meal: '食べ物', sightseeing: '見どころ' };

export const recommendationSchema = z.object({
  id: idSchema,
  title,
  near: idSchema,
  category: z.enum(recommendationKinds).optional(),
  place: detail.optional(),
  highlight: z.string().trim().max(180).optional(),
  indoor: z.boolean(),
  stay: minutes.min(1),
  outward: minutes.nullable(),
  return: minutes.nullable(),
  hours: windows,
});

export const actualSchema = z.object({ status: z.enum(['arrived', 'finished', 'skipped']), at: time });
export const documentSchema = z.object({
  activities: z.array(activitySchema).max(150),
  recommendations: z.array(recommendationSchema).max(60),
  actuals: z.record(idSchema, z.object({
    arrived: time.optional(), finished: time.optional(), skipped: time.optional(),
  }).refine((event) => Boolean(event.arrived || event.finished || event.skipped)
    && !(event.finished && event.skipped)
    && !(event.arrived && (event.finished || event.skipped) && Date.parse(event.arrived) > Date.parse((event.finished ?? event.skipped)!)), '実績の時刻が矛盾しています')),
}).superRefine((doc, ctx) => {
  for (const key of ['activities', 'recommendations'] as const) {
    if (new Set(doc[key].map(({ id }) => id)).size !== doc[key].length) {
      ctx.addIssue({ code: 'custom', path: [key], message: '同じ ID が複数あります' });
    }
  }
  const ids = new Set(doc.activities.map(({ id }) => id));
  if (doc.recommendations.some(({ near }) => !ids.has(near)) || Object.keys(doc.actuals).some((id) => !ids.has(id))) {
    ctx.addIssue({ code: 'custom', message: '寄り道または実績から参照されている予定です' });
  }
});

export const proposalInputSchema = z.object({
  anchorId: idSchema,
  mode: z.enum(['delta', 'actual', 'ai']),
  delta: z.number().int().min(-720).max(720).optional(),
  prompt: z.string().trim().min(1).max(400).optional(),
}).refine(({ mode, delta, prompt }) => mode === 'delta' ? delta !== undefined : mode === 'ai' ? Boolean(prompt) : true);

export type Activity = z.infer<typeof activitySchema>;
export type Recommendation = z.infer<typeof recommendationSchema>;
export type Actual = z.infer<typeof actualSchema>;
export type Document = z.infer<typeof documentSchema>;
export type ProposalInput = z.infer<typeof proposalInputSchema>;
export type Trip = z.infer<typeof tripCreateSchema> & { id: string; role: Role; version: number; document: Document };
export type TripItem = Omit<Trip, 'document' | 'version'>;
export type Candidate = { label: string; reason: string; document: Document };
export type Proposal = {
  id: string | null;
  baseVersion: number;
  candidates: Candidate[];
  issues: string[];
  unconfirmed: string[];
};
export type History = {
  version: number;
  at: string;
  actor: string;
  kind: 'edit' | 'actual' | 'proposal' | 'undo';
  undoTarget: number | null;
  before: Document;
  after: Document;
};

export const emptyDocument: Document = { activities: [], recommendations: [], actuals: {} };
export const epoch = (value: string) => Date.parse(value) / 60_000;
export const stamp = (value: number) => new Date(value * 60_000).toISOString();
export const ordered = (activities: Activity[]) => [...activities].sort((a, b) => epoch(a.start) - epoch(b.start) || a.id.localeCompare(b.id));
export const localDay = (value: string, zone: string) => DateTime.fromISO(value, { zone }).toISODate() ?? '';
export const clock = (value: string | null, zone: string) => value ? DateTime.fromISO(value, { zone }).toFormat('HH:mm') : '未確認';
export const dateTimeText = (value: string, zone: string) => DateTime.fromISO(value, { zone }).setLocale('ja').toFormat('M/d (ccc) HH:mm');
export const localInput = (value: string, zone: string) => DateTime.fromISO(value, { zone }).toFormat("yyyy-MM-dd'T'HH:mm");

export function parseLocal(value: string, zone: string, existing?: string) {
  if (existing && localInput(existing, zone) === value) return existing;
  const parsed = DateTime.fromISO(value, { zone });
  if (!parsed.isValid || parsed.toFormat("yyyy-MM-dd'T'HH:mm") !== value || parsed.getPossibleOffsets().length !== 1) {
    throw new Error('旅行先で一意に存在する日時を入力してください。夏時間の切り替え前後は別の時刻を指定してください。');
  }
  return parsed.toUTC().toISO()!;
}

export function difference(before: Document, after: Document) {
  const prior = new Map(before.activities.map((activity) => [activity.id, activity]));
  const next = new Map(after.activities.map((activity) => [activity.id, activity]));
  const ids = new Set([...prior.keys(), ...next.keys()]);
  const activities = [...ids].flatMap((id) => {
    const from = prior.get(id);
    const to = next.get(id);
    if (JSON.stringify(from) === JSON.stringify(to)) return [];
    return [{ from, to }];
  });
  const actuals = [...new Set([...Object.keys(before.actuals), ...Object.keys(after.actuals)])]
    .filter((id) => JSON.stringify(before.actuals[id]) !== JSON.stringify(after.actuals[id]))
    .map((id) => ({ title: next.get(id)?.title ?? prior.get(id)?.title ?? '', from: before.actuals[id], to: after.actuals[id] }));
  const priorRecommendations = new Map(before.recommendations.map((item) => [item.id, item]));
  const nextRecommendations = new Map(after.recommendations.map((item) => [item.id, item]));
  const recommendations = [...new Set([...priorRecommendations.keys(), ...nextRecommendations.keys()])].flatMap((id) => {
    const from = priorRecommendations.get(id);
    const to = nextRecommendations.get(id);
    return JSON.stringify(from) === JSON.stringify(to) ? [] : [{ from, to }];
  });
  return { activities, actuals, recommendations };
}
