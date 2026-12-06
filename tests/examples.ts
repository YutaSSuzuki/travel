import type { Activity, Document } from '../shared/model.ts';

export const newId = (serial: number) => `30000000-0000-4000-8000-${String(serial).padStart(12, '0')}`;
export const utc = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 7, hour, minute)).toISOString();
export const activity = (serial: number, title: string, start: string, end: string, rest: Partial<Activity> = {}): Activity => ({
  id: newId(serial), title, start, end, place: '', category: 'sightseeing', fixed: false, priority: 3,
  shorten: false, skippable: false, minStay: 10, travel: 5, buffer: 5, hours: [], boarding: null, ...rest,
});

export function example(): Document {
  return { activities: [
    activity(1, '庭園', utc(0), utc(1), { shorten: true, hours: [{ open: utc(0), close: utc(3) }] }),
    activity(2, '展望台', utc(1, 10), utc(1, 40), { shorten: true, skippable: true, priority: 1, hours: [{ open: utc(1), close: utc(2) }] }),
    activity(3, '電車', utc(2), utc(2, 30), { fixed: true, category: 'transit', travel: 10, buffer: 10, connections: [{ from: newId(1), travel: 10, buffer: 10 }] }),
  ], recommendations: [], actuals: {} };
}
