import { DateTime } from 'luxon';
import { z } from 'zod';
import { activitySchema, parseLocal } from './model.ts';
import type { Activity } from './model.ts';

const fields = activitySchema.shape;
const timestamp = z.iso.datetime({ offset: true, local: true });
const inputActivity = z.strictObject({
  title: fields.title,
  category: fields.category,
  start: timestamp,
  end: timestamp,
  place: fields.place.default(''),
  fixed: fields.fixed.optional(),
  priority: fields.priority.default(3),
  shorten: fields.shorten.default(false),
  skippable: fields.skippable.default(false),
  minStay: fields.minStay.default(0),
  travel: fields.travel.default(null),
  buffer: fields.buffer.default(null),
  hours: z.array(z.strictObject({ open: timestamp, close: timestamp })).max(20).default([]),
  boarding: fields.boarding.default(null),
});
const itineraryFile = z.strictObject({
  activities: z.array(inputActivity).min(1, '取り込む予定がありません。').max(150, '予定は一度に150件まで取り込めます。'),
});

export const itineraryJsonLimit = 350_000;

function toUtc(value: string, zone: string) {
  if (!/(?:Z|[+-]\d\d:\d\d)$/.test(value)) parseLocal(value.slice(0, 16), zone);
  return DateTime.fromISO(value, { zone }).toUTC().toISO()!;
}

function firstError(error: z.ZodError) {
  const issue = error.issues[0];
  const [collection, index, ...field] = issue.path;
  return collection === 'activities' && typeof index === 'number'
    ? `予定 ${index + 1} 件目${field.length ? `（${field.join('.')}）` : ''} · ${issue.message}`
    : issue.message;
}

export function readItineraryJson(text: string, zone: string): Activity[] {
  if (new TextEncoder().encode(text).length > itineraryJsonLimit) throw new Error('JSONの容量は350 KBまでです。');
  let source: unknown;
  try {
    source = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('有効なJSONを入力してください。');
  }
  const parsed = itineraryFile.safeParse(Array.isArray(source) ? { activities: source } : source);
  if (!parsed.success) throw new Error(firstError(parsed.error));

  const inputTime = (value: string, index: number, field: string) => {
    try { return toUtc(value, zone); }
    catch (error) { throw new Error(`予定 ${index + 1} 件目（${field}） · ${(error as Error).message}`); }
  };
  return parsed.data.activities.map((entry, index) => {
    const activity = activitySchema.safeParse({
      ...entry,
      id: crypto.randomUUID(),
      start: inputTime(entry.start, index, 'start'),
      end: inputTime(entry.end, index, 'end'),
      fixed: entry.fixed ?? Boolean(entry.boarding),
      hours: entry.hours.map(({ open, close }, slot) => ({
        open: inputTime(open, index, `hours.${slot}.open`),
        close: inputTime(close, index, `hours.${slot}.close`),
      })),
    });
    if (!activity.success) {
      const issue = activity.error.issues[0];
      throw new Error(`予定 ${index + 1} 件目${issue.path.length ? `（${issue.path.join('.')}）` : ''} · ${issue.message}`);
    }
    return activity.data;
  });
}
