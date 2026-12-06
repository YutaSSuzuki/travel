import { documentSchema } from '../shared/model.ts';
import type { Document } from '../shared/model.ts';

type Entity = { id: string };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function undoFields<T extends object>(before: T | undefined, after: T | undefined, current: T | undefined): T | undefined {
  if (same(before, after)) return current;
  if (!before || !after) {
    if (!same(after, current)) throw new Error('対象の項目に後続の変更があります。');
    return before;
  }
  if (!current) throw new Error('対象の項目は後から削除されています。');
  const result = { ...current };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof T>) {
    if (same(before[key], after[key])) continue;
    if (!same(after[key], current[key])) throw new Error('同じ項目に後続の変更があります。');
    if (before[key] === undefined) delete result[key];
    else result[key] = before[key];
  }
  return result;
}

function undoCollection<T extends Entity>(before: T[], after: T[], current: T[]) {
  const from = new Map(before.map((item) => [item.id, item]));
  const to = new Map(after.map((item) => [item.id, item]));
  const result = new Map(current.map((item) => [item.id, item]));
  for (const id of new Set([...from.keys(), ...to.keys()])) {
    const replacement = undoFields(from.get(id), to.get(id), result.get(id));
    if (replacement) result.set(id, replacement);
    else result.delete(id);
  }
  return [...result.values()];
}

export function undoChange(before: Document, after: Document, current: Document) {
  const actuals = { ...current.actuals };
  for (const id of new Set([...Object.keys(before.actuals), ...Object.keys(after.actuals)])) {
    const replacement = undoFields(before.actuals[id], after.actuals[id], current.actuals[id]);
    if (replacement) actuals[id] = replacement;
    else delete actuals[id];
  }
  const result = documentSchema.safeParse({
    activities: undoCollection(before.activities, after.activities, current.activities),
    recommendations: undoCollection(before.recommendations, after.recommendations, current.recommendations),
    actuals,
  });
  if (!result.success) throw new Error('取り消すと後から登録した予定・寄り道・実績との整合性が崩れます。');
  return result.data;
}
