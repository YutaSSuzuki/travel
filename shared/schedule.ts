import { clock, dateTimeText, documentSchema, epoch, localDay, ordered, stamp } from './model.ts';
import type { Activity, Candidate, Document, ProposalInput, Recommendation } from './model.ts';

export function departure(activity: Activity | undefined) {
  if (!activity || activity.travel === null || activity.buffer === null) return null;
  return stamp(epoch(activity.start) - activity.travel - activity.buffer);
}

export function legTo(activities: Activity[], activity: Activity, from: Activity | undefined) {
  const previous = activities[activities.indexOf(activity) - 1];
  if (previous?.id === from?.id) return activity;
  const alternate = activity.connections?.find((connection) => connection.from === from?.id);
  return { ...activity, travel: alternate?.travel ?? null, buffer: alternate?.buffer ?? null };
}

export function guide(document: Document, now: string, day: string, zone: string, isToday: boolean) {
  const plan = ordered(document.activities);
  const items = plan.filter((item) => !document.actuals[item.id]?.skipped);
  const moment = epoch(now);
  const active = isToday ? items.filter((item) => {
    const actual = document.actuals[item.id];
    return actual?.arrived && epoch(actual.arrived) <= moment && !actual.finished;
  }).sort((a, b) => epoch(document.actuals[b.id].arrived!) - epoch(document.actuals[a.id].arrived!))[0] : undefined;
  const planned = active ? undefined : items.find((item) => {
    if (document.actuals[item.id]?.finished) return false;
    return isToday
      ? epoch(item.start) <= moment && epoch(item.end) > moment
      : localDay(item.start, zone) === day;
  });
  const current = active ?? planned;
  const recent = isToday && !current ? items.filter((item) => {
    const finished = document.actuals[item.id]?.finished;
    return finished && epoch(finished) <= moment;
  }).sort((a, b) => epoch(document.actuals[b.id].finished!) - epoch(document.actuals[a.id].finished!))[0] : undefined;
  const next = current
    ? items.slice(items.indexOf(current) + 1).find((item) => !document.actuals[item.id]?.finished)
    : items.find((item) => !document.actuals[item.id]?.finished
      && (isToday ? epoch(item.start) > moment : localDay(item.start, zone) === day));
  const nextIndex = next ? items.indexOf(next) : -1;
  const nextFrom = current ?? recent ?? (nextIndex > 0 ? items[nextIndex - 1] : undefined);
  const deadline = next ? departure(legTo(plan, next, nextFrom)) : null;
  const fixedIndex = nextIndex < 0 ? -1 : items.findIndex((item, index) => index >= nextIndex && item.fixed && !document.actuals[item.id]?.finished);
  const fixed = fixedIndex < 0 ? undefined : items[fixedIndex];
  const fixedFrom = fixed === next ? nextFrom : fixedIndex > 0 ? items[fixedIndex - 1] : undefined;
  const fixedDeadline = fixed ? departure(legTo(plan, fixed, fixedFrom)) : null;
  return {
    current, recent, next, deadline, fixed, fixedFrom, fixedDeadline,
    remaining: isToday && deadline ? Math.max(0, Math.floor(epoch(deadline) - moment)) : null,
    overdue: Boolean(isToday && deadline && epoch(deadline) < moment),
  };
}

function fullyInHours(start: number, end: number, hours: Recommendation['hours']) {
  return hours.some(({ open, close }) => start >= epoch(open) && end <= epoch(close));
}

export function findRecommendation(item: Recommendation, available: number, leave: number | null) {
  if (leave === null || item.outward === null || item.return === null || !item.hours.length) return null;
  const start = item.hours.map(({ open, close }) => {
    const first = Math.max(available + item.outward!, epoch(open));
    return first + item.stay <= epoch(close) ? first : Infinity;
  }).reduce((a, b) => Math.min(a, b), Infinity);
  const end = start + item.stay;
  return end + item.return <= leave ? { start, end } : null;
}

type State = { ready: number; from?: Activity; items: Activity[]; lost: number; compression: number; movement: number };
type Result = { candidates: Candidate[]; issues: string[]; unconfirmed: string[] };

export function buildCandidates(document: Document, input: ProposalInput, now: string, zone: string, aiIds: string[] = []): Result {
  const items = ordered(document.activities);
  const anchorIndex = items.findIndex((item) => item.id === input.anchorId);
  const anchor = items[anchorIndex];
  if (!anchor) return { candidates: [], issues: ['起点の予定が見つかりません。'], unconfirmed: [] };
  const actual = document.actuals[anchor.id];
  const actualStart = actual?.arrived ? epoch(actual.arrived) : undefined;
  const planEnd = epoch(anchor.end);
  const expectedDuration = planEnd - epoch(anchor.start);
  const estimatedEnd = actualStart === undefined ? planEnd : actualStart + expectedDuration;
  let ready = actual?.finished ? epoch(actual.finished) : actual?.skipped ? epoch(actual.skipped) : estimatedEnd;
  if (input.mode === 'delta') {
    ready += input.delta ?? 0;
    if (anchor.fixed && !actual?.finished) ready = Math.max(planEnd, ready);
  }
  if (input.mode === 'ai') ready = Math.max(ready, epoch(now));
  if (input.mode === 'actual' && !actual) return { candidates: [], issues: ['先に実績を記録してください。'], unconfirmed: [] };
  if (!actual?.finished && !actual?.skipped && ready < (actualStart ?? epoch(anchor.start)) + anchor.minStay) {
    return { candidates: [], issues: ['起点の予定で最小滞在時間を確保できません。'], unconfirmed: [] };
  }
  const checkFrom = Math.max(anchorIndex, items.findLastIndex((item) => Boolean(document.actuals[item.id])));
  if (checkFrom > anchorIndex) {
    return { candidates: [], issues: ['起点より後に記録済みの実績があります。直近の実績から再計算してください。'], unconfirmed: [] };
  }
  const prefix = items.slice(0, anchorIndex + 1);
  if (input.mode === 'delta' && !anchor.fixed && !actual?.finished && !actual?.skipped) {
    const start = actualStart ?? epoch(anchor.start);
    if (ready <= start || (ready - start < expectedDuration && !anchor.shorten)) {
      return { candidates: [], issues: ['起点の予定は指定した時刻まで短縮できません。'], unconfirmed: [] };
    }
    if (anchor.hours.length && !fullyInHours(start, ready, anchor.hours)) {
      return { candidates: [], issues: ['起点の予定が登録済みの営業時間を外れます。'], unconfirmed: [] };
    }
    prefix[anchorIndex] = { ...anchor, start: stamp(start), end: stamp(ready) };
  }
  const remainder = items.slice(anchorIndex + 1);
  const problems: string[] = [];
  const unconfirmed: string[] = [];

  function solve(comfortable: boolean) {
    const compare = (a: State, b: State) => a.lost - b.lost || a.compression - b.compression || a.movement - b.movement || a.ready - b.ready;
    const from = actual?.skipped ? prefix.slice(0, -1).findLast((item) => !document.actuals[item.id]?.skipped) : anchor;
    let states: State[] = [{ ready, from, items: prefix, lost: 0, compression: 0, movement: 0 }];
    for (const item of remainder) {
      const subsequent: State[] = [];
      const duration = epoch(item.end) - epoch(item.start);
      const durations = item.fixed || !item.shorten
        ? [duration]
        : [...new Set([duration, Math.max(1, item.minStay)])];
      let earliestArrival = Infinity;
      for (const state of states) {
        const leg = legTo(items, item, state.from);
        const { travel, buffer } = leg;
        if (item.skippable && !item.fixed) {
          subsequent.push({ ...state, lost: state.lost + item.priority });
        }
        if (travel === null || buffer === null) continue;
        const earliest = state.ready + travel + buffer + (comfortable ? 10 : 0);
        earliestArrival = Math.min(earliestArrival, earliest);
        for (const stay of durations) {
          const starts = item.fixed
            ? [epoch(item.start)]
            : item.hours.length
              ? item.hours.map(({ open }) => Math.max(earliest, epoch(open)))
              : [earliest];
          for (const start of starts) {
            const end = start + stay;
            if (start < earliest || (item.hours.length && !fullyInHours(start, end, item.hours))) continue;
            subsequent.push({
              ready: end, from: item, items: [...state.items, { ...leg, start: stamp(start), end: stamp(end) }],
              lost: state.lost, compression: state.compression + (duration - stay) * item.priority,
              movement: state.movement + Math.abs(start - epoch(item.start)),
            });
            if (!item.fixed && epoch(item.start) > start && (!item.hours.length || fullyInHours(epoch(item.start), epoch(item.end), item.hours)) && stay === duration) {
              subsequent.push({
                ready: epoch(item.end), from: item, items: [...state.items, leg],
                lost: state.lost, compression: state.compression, movement: state.movement,
              });
            }
          }
        }
      }
      if (!subsequent.length) {
        if (!comfortable) {
          const reason = !Number.isFinite(earliestArrival)
            ? '出発元からの移動時間または余裕時間が未確認です'
            : item.fixed
              ? `固定時刻 ${dateTimeText(item.start, zone)} と移動・余裕時間または営業時間を両立できません（最早到着 ${dateTimeText(stamp(earliestArrival), zone)}）`
              : '営業時間内に移動と最小滞在時間を確保できません';
          problems.push(`${item.title} — ${reason}。`);
        }
        return undefined;
      }
      // Preserve the best score for each end time, plus the earliest state for tight connections.
      subsequent.sort(compare);
      const byTime = new Map<string, State>();
      const fastestByOrigin = new Map<string | undefined, State>();
      for (const state of subsequent) {
        const key = `${state.from?.id ?? ''}:${state.ready}`;
        if (!byTime.has(key)) byTime.set(key, state);
        const fastest = fastestByOrigin.get(state.from?.id);
        if (!fastest || fastest.ready > state.ready) fastestByOrigin.set(state.from?.id, state);
      }
      const unique = [...byTime.values()];
      states = [...new Set([...unique.slice(0, 120), ...fastestByOrigin.values()])];
    }
    return states.sort(compare)[0];
  }

  const best = solve(false);
  const comfortable = best ? solve(true) : undefined;
  const candidates: Candidate[] = [];
  function add(label: string, reason: string, activities: Activity[]) {
    const ids = new Set(activities.map(({ id }) => id));
    const next = { ...document, activities, recommendations: document.recommendations.filter(({ near }) => ids.has(near)) };
    if (JSON.stringify(ordered(document.activities)) === JSON.stringify(ordered(activities))
      || candidates.some(({ document }) => JSON.stringify(document.activities) === JSON.stringify(activities))) return;
    const checked = documentSchema.safeParse(next);
    if (checked.success) candidates.push({ label, reason, document: checked.data });
  }
  if (input.mode !== 'ai' && best) {
    add('予定をなるべく残す案', '優先度の高い予定を残しながら、移動と滞在に必要な時間を確保しました。', best.items);
    if (comfortable) add('余裕を持たせる案', '各予定の移動に登録済みの余裕時間と追加の10分を確保しました。', comfortable.items);
  }

  const baseline = best?.items;
  if (baseline && (input.mode === 'ai' || ready < planEnd) && !actual?.skipped) {
    const next = baseline[anchorIndex + 1];
    const deadline = departure(next);
    const leave = deadline ? epoch(deadline) : null;
    for (const item of document.recommendations.filter(({ id, near }) => near === anchor.id && (input.mode !== 'ai' || aiIds.includes(id)))) {
      if (item.outward === null || item.return === null || !item.hours.length || leave === null) {
        unconfirmed.push(`${item.title} — 営業時間、往復移動、または次の出発期限が未確認です。`);
        continue;
      }
      const timing = findRecommendation(item, ready, leave);
      if (!timing || baseline.some((activity) => activity.recommendationId === item.id)) continue;
      const stop: Activity = {
        id: crypto.randomUUID(), title: item.title, place: item.place ?? '', category: item.category ?? 'sightseeing',
        start: stamp(timing.start), end: stamp(timing.end), fixed: false,
        priority: 1, shorten: false, skippable: true, minStay: item.stay,
        travel: item.outward, buffer: 0, hours: item.hours, boarding: null, recommendationId: item.id,
      };
      // Returning to the anchor is part of the leg to the next activity.
      const fallback = { from: anchor.id, travel: next.travel!, buffer: next.buffer! };
      const connections = [fallback, ...(next.connections ?? []).filter(({ from }) => from !== fallback.from)].slice(0, 20);
      const onward = { ...next, travel: next.travel! + item.return, connections };
      if (onward.travel > 1440) continue;
      add(`寄り道 · ${item.title}`, `${clock(stop.start, zone)}から${item.stay}分滞在し、元の場所へ戻って次の予定へ向かいます。`,
        [...baseline.slice(0, anchorIndex + 1), stop, onward, ...baseline.slice(anchorIndex + 2)]);
      if (candidates.length >= 6) break;
    }
  }
  const unverifiedHours = new Set(candidates.flatMap((candidate) => candidate.document.activities.slice(anchorIndex + 1))
    .filter((item) => !item.hours.length && (item.category === 'sightseeing' || item.category === 'meal'))
    .map((item) => item.title));
  for (const title of unverifiedHours) unconfirmed.push(`${title} — 営業時間は未確認です。`);
  if (!candidates.length && !problems.length) problems.push(input.mode === 'ai'
    ? '登録済み候補に、相談内容と時間条件に合う寄り道がありません。'
    : '変更が必要な後続予定や、時間内に収まる登録済みの寄り道がありません。');
  return { candidates, issues: problems, unconfirmed: [...new Set(unconfirmed)] };
}
