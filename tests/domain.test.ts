import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readItineraryJson } from '../shared/itinerary-json.ts';
import { documentSchema, epoch, localDay, parseLocal, stamp } from '../shared/model.ts';
import { buildCandidates, departure, findRecommendation, guide } from '../shared/schedule.ts';
import { undoChange } from '../server/undo.ts';
import { aiRecommendations } from '../server/integrations.ts';
import type { Env } from '../server/auth.ts';
import { example, newId, utc } from './examples.ts';

const zone = 'Asia/Tokyo';

test('departure and arrival are distinct, including a different local day and missing transfer', () => {
  const { activities } = example();
  const next = { ...activities[2], start: utc(15, 5) };
  assert.equal(departure(next), utc(14, 45));
  assert.equal(localDay(next.start, zone), '2026-12-08');
  assert.equal(localDay(departure(next)!, zone), '2026-12-07');
  assert.equal(departure({ ...next, travel: null }), null);
  assert.throws(() => parseLocal('2026-03-08T02:30', 'America/New_York'));
  assert.throws(() => parseLocal('2026-11-01T01:30', 'America/New_York'));
  assert.equal(parseLocal('2026-12-08T00:05', zone), next.start);
});

test('manual arrival and completion take precedence over the planned current activity', () => {
  const document = example();
  document.actuals[newId(1)] = { arrived: utc(0, 30) };
  const now = utc(1, 20);
  const live = guide(document, now);
  assert.equal(live.current?.id, newId(1));
  assert.equal(live.next?.id, newId(2));
  assert.equal(live.fixed?.id, newId(3));
  assert.equal(live.overdue, true);
  document.actuals[newId(1)].finished = utc(1, 19);
  const finished = guide(document, now);
  assert.equal(finished.current?.id, newId(2));
});

test('15-minute delay preserves fixed train and generates two feasible options', () => {
  const document = example();
  const result = buildCandidates(document, { anchorId: newId(1), mode: 'delta', delta: 15 }, utc(0, 50), zone);
  assert.equal(result.candidates.length, 2);
  for (const candidate of result.candidates) {
    const items = candidate.document.activities;
    assert.equal(items.find(({ id }) => id === newId(3))?.start, utc(2));
    assert.equal(items[0].end, utc(1, 15));
    items.slice(1).forEach((item, index) => assert.ok(epoch(item.start) >= epoch(items[index].end) + item.travel! + item.buffer!));
    assert.ok(documentSchema.safeParse(candidate.document).success);
  }
  assert.equal(result.candidates[0].document.activities[1].end, utc(1, 35));
  assert.equal(result.candidates[1].document.activities.length, 2);
});

test('impossible timing and unconfirmed transfers are reported with the affected plan', () => {
  const document = example();
  let result = buildCandidates(document, { anchorId: newId(1), mode: 'delta', delta: 45 }, utc(0, 50), zone);
  assert.equal(result.candidates.length, 0);
  assert.match(result.issues.join(' '), /電車.*固定時刻/);
  document.activities[2].travel = null;
  document.activities[2].connections = [];
  result = buildCandidates(document, { anchorId: newId(1), mode: 'delta', delta: 15 }, utc(0, 50), zone);
  assert.match(result.issues.join(' '), /電車.*未確認/);
});

test('early completion keeps actuals and only proposes registered stops that fit round-trip and hours', () => {
  const document = example();
  document.actuals[newId(1)] = { arrived: utc(0), finished: utc(0, 40) };
  const item = { id: newId(8), near: newId(1), title: '屋内展示', category: 'meal' as const, place: '架空の売店', indoor: true, stay: 8, outward: 2, return: 2,
    hours: [{ open: utc(0), close: utc(1) }] };
  document.recommendations = [item, { ...item, id: newId(9), title: '未確認の店', hours: [] }, { ...item, id: newId(10), title: '遠い店', return: 60 }];
  const result = buildCandidates(document, { anchorId: newId(1), mode: 'actual' }, utc(0, 40), zone);
  const stop = result.candidates.find((candidate) => candidate.label.includes('屋内展示'));
  assert.ok(stop);
  assert.deepEqual(stop.document.actuals, document.actuals);
  const added = stop.document.activities.find((entry) => entry.recommendationId);
  assert.equal(added?.start, utc(0, 42));
  assert.equal(added?.category, 'meal');
  assert.equal(added?.place, '架空の売店');
  assert.ok(result.unconfirmed.some((item) => item.includes('未確認の店')));
  assert.ok(!result.candidates.some((candidate) => candidate.label.includes('遠い店')));
  assert.equal(findRecommendation(item, epoch(utc(0, 56)), null), null);
  assert.equal(findRecommendation(item, epoch(utc(0, 56)), epoch(utc(2))), null);
});

test('undo preserves unrelated fields and refuses to overwrite a later edit to the same field', () => {
  const before = example();
  const after = structuredClone(before);
  after.activities[0].title = '庭園の散策';
  const current = structuredClone(after);
  current.activities[0].place = '北口';
  current.activities[1].end = stamp(epoch(current.activities[1].end) - 10);
  const undone = undoChange(before, after, current);
  assert.equal(undone.activities[0].title, before.activities[0].title);
  assert.equal(undone.activities[0].place, '北口');
  assert.equal(undone.activities[1].end, current.activities[1].end);
  current.activities[0].title = '後続のタイトル';
  assert.throws(() => undoChange(before, after, current), /後続の変更/);
});

test('AI selection excludes invented IDs, validates time constraints, and sends only candidate attributes', async (t) => {
  const document = example();
  const item = { id: newId(8), near: newId(1), title: '屋内展示', indoor: true, stay: 8, outward: 2, return: 2,
    hours: [{ open: utc(0), close: utc(3) }] };
  document.recommendations = [{ ...item, return: 120 }];
  document.actuals[newId(1)] = { finished: utc(0, 40) };
  const env = { OPENAI_API_KEY: 'fake', OPENAI_MODEL: 'fake',
    DB: { prepare: () => ({ bind: () => ({ first: async () => 1 }) }) } } as unknown as Env;
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    assert.equal(body.store, false);
    assert.deepEqual(Object.keys(JSON.parse(body.input).options[0]), ['id', 'title', 'indoor', 'outward', 'back', 'stay']);
    return Response.json({ output: [{ content: [{ type: 'output_text', text: JSON.stringify({ ids: [newId(99), item.id] }) }] }] });
  });
  const answer = await aiRecommendations(env, 'editor@example.test', '雨なので屋内', document.recommendations);
  assert.deepEqual(answer.ids, [item.id]);
  let result = buildCandidates(document, { anchorId: newId(1), mode: 'ai', prompt: '雨なので屋内' }, utc(0, 40), zone, answer.ids);
  assert.equal(result.candidates.length, 0);
  document.recommendations = [item];
  result = buildCandidates(document, { anchorId: newId(1), mode: 'ai', prompt: '雨なので屋内' }, utc(0, 40), zone, answer.ids);
  assert.equal(result.candidates.length, 1);
});

test('a skipped intermediate visit needs a registered direct leg', () => {
  const document = example();
  document.activities[2].connections = [];
  const result = buildCandidates(document, { anchorId: newId(1), mode: 'delta', delta: 30 }, utc(0, 50), zone);
  assert.equal(result.candidates.length, 0);
  assert.match(result.issues.join(' '), /電車/);
  document.actuals[newId(2)] = { skipped: utc(1, 10) };
  const next = guide(document, utc(1, 15));
  assert.equal(next.next?.id, newId(3));
  assert.equal(next.deadline, null);
});


test('JSON import normalizes local and offset dates and reports the failing row', () => {
  const entry = { title: '庭園を散策', category: 'sightseeing', start: '2026-12-07T23:50', end: '2026-12-08T00:30:00+09:00' };
  const imported = readItineraryJson(JSON.stringify({ activities: [entry] }), zone);
  assert.equal(imported[0].start, utc(14, 50));
  assert.equal(imported[0].end, utc(15, 30));
  assert.equal(imported[0].travel, null);
  assert.equal(imported[0].buffer, null);
  assert.equal(imported[0].fixed, false);

  const boarding = { mode: 'train', stop: '架空駅', line: '', direction: '', platform: '' };
  const transit = readItineraryJson(JSON.stringify([{ ...entry, category: 'transit', boarding,
    hours: [{ open: '2026-12-07T14:00:00Z', close: '2026-12-08T01:00' }],
  }]), zone);
  assert.equal(transit[0].fixed, true);
  assert.equal(transit[0].hours[0].close, utc(16));
  assert.throws(() => readItineraryJson(JSON.stringify([entry, { ...entry, end: entry.start }]), zone), /予定 2 件目（end）/);
  assert.throws(() => readItineraryJson(JSON.stringify([{ ...entry, start: '2026-11-01T01:30:00' }]), 'America/New_York'), /予定 1 件目（start）/);
  assert.throws(() => readItineraryJson('[]', zone), /取り込む予定がありません/);
  assert.throws(() => readItineraryJson('文章', zone), /有効なJSON/);
});
