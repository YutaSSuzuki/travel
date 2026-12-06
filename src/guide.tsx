import { useMemo, useState } from 'react';
import { ArrowDown, BusFront, CalendarDays, Check, ChevronDown, Clock3, Footprints, Hotel, MapPin, Mountain, TrainFront, Utensils } from 'lucide-react';
import { DateTime } from 'luxon';
import { categoryLabel, clock, dateTimeText, epoch, localDay, ordered, recommendationKinds, recommendationLabel, stamp, statusLabel } from '../shared/model.ts';
import type { Activity, Document, Trip } from '../shared/model.ts';
import { findRecommendation, guide } from '../shared/schedule.ts';

export const categoryIcon = { sightseeing: Mountain, meal: Utensils, stay: Hotel, transit: TrainFront };

export function ActivityIcon({ item }: { item: Activity }) {
  const Icon = item.boarding?.mode === 'bus' ? BusFront : categoryIcon[item.category];
  return <span className={`activity-icon ${item.category}`}><Icon size={18} aria-hidden="true" /></span>;
}

function Boarding({ item, formatTime }: { item: Activity; formatTime: (value: string) => string }) {
  const boarding = item.boarding;
  if (!boarding) return null;
  const train = boarding.mode === 'train';
  return <dl className="boarding">
    <div><dt>{train ? '駅' : '停留所'}</dt><dd>{boarding.stop || '未確認'}</dd></div>
    <div><dt>{train ? '路線' : '系統'}</dt><dd>{boarding.line || '未確認'}</dd></div>
    <div><dt>方面</dt><dd>{boarding.direction || '未確認'}</dd></div>
    <div><dt>{train ? '番線' : '乗り場'}</dt><dd>{boarding.platform || '未確認'}</dd></div>
    <div><dt>発車</dt><dd>{formatTime(item.start)}</dd></div>
  </dl>;
}

export function actualText(actual: Document['actuals'][string], zone: string, formatTime = (value: string) => dateTimeText(value, zone)) {
  return (['arrived', 'finished', 'skipped'] as const)
    .filter((status) => actual[status]).map((status) => `${statusLabel[status]} ${formatTime(actual[status]!)}`).join(' ／ ');
}

function nextLabel(item: Activity) {
  if (item.boarding) return `${item.boarding.stop || item.place || item.title}の乗り場へ向かう`;
  return `${item.place || item.title}へ向かう`;
}

function scheduledDays(activities: Activity[], zone: string) {
  const dates = new Set<string>();
  for (const item of activities) {
    let cursor = DateTime.fromISO(item.start, { zone }).startOf('day');
    const last = DateTime.fromMillis(Date.parse(item.end) - 1, { zone }).startOf('day');
    dates.add(last.toISODate()!);
    for (let count = 0; cursor < last && count < 180; count += 1) {
      dates.add(cursor.toISODate()!);
      cursor = cursor.plus({ days: 1 }).startOf('day');
    }
  }
  return [...dates];
}

export function Guide({ trip, now }: { trip: Trip; now: string }) {
  const [selection, setSelection] = useState<{ date: string; today: string }>();
  const today = localDay(now, trip.zone);
  const startOfToday = DateTime.fromISO(today, { zone: trip.zone }).startOf('day');
  const startOfTomorrow = startOfToday.plus({ days: 1 }).startOf('day');
  const tomorrow = startOfTomorrow.toISODate()!;
  const scheduled = useMemo(() => scheduledDays(trip.document.activities, trip.zone), [trip.document.activities, trip.zone]);
  const dates = [...new Set([...scheduled, today, tomorrow])].sort();
  const day = selection?.today === today && dates.includes(selection.date) ? selection.date : today;
  const isToday = day === today;
  const startOfDay = DateTime.fromISO(day, { zone: trip.zone }).startOf('day');
  const endOfDay = startOfDay.plus({ days: 1 }).startOf('day');
  const previousDay = startOfDay.minus({ days: 1 }).toISODate();
  const nextDay = endOfDay.toISODate();
  const formatTime = (value: string) => {
    const valueDay = localDay(value, trip.zone);
    if (valueDay === day) return clock(value, trip.zone);
    if (valueDay === nextDay) return `翌日 ${clock(value, trip.zone)}`;
    if (valueDay === previousDay) return `前日 ${clock(value, trip.zone)}`;
    return dateTimeText(value, trip.zone);
  };
  const items = ordered(trip.document.activities);
  const info = guide(trip.document, now);
  const { next, deadline, fixed } = info;
  const dayItems = items.filter((item) => Date.parse(item.start) < endOfDay.toMillis()
    && Date.parse(item.end) > startOfDay.toMillis());
  const context = info.current ?? info.recent;
  const realCurrent = context && trip.document.actuals[context.id];
  const recentlyHere = realCurrent?.finished && localDay(realCurrent.finished, trip.zone) === today;
  const showRecommendations = context && context.category !== 'transit' && (info.current || recentlyHere);
  const availability = info.current && realCurrent?.arrived
    ? Math.max(epoch(now), epoch(realCurrent.arrived) + info.current.minStay)
    : info.current ? Math.max(epoch(now), epoch(info.current.end)) : epoch(now);
  const leave = next ? (deadline ? epoch(deadline) : null) : startOfTomorrow.toMillis() / 60_000;
  const nearby = showRecommendations ? trip.document.recommendations
    .filter(({ id, near }) => near === context.id && !items.some((item) => item.recommendationId === id)) : [];
  const related = nearby.flatMap((item) => {
    const timing = findRecommendation(item, availability, leave);
    return timing ? [{ item, timing }] : [];
  }).sort((a, b) => a.timing.start - b.timing.start);
  return <>
    <div className="guide-date">
      <CalendarDays size={19} aria-hidden="true" />
      <label htmlFor="guide-day">表示日</label>
      <select id="guide-day" value={day} onChange={(event) => setSelection({ date: event.target.value, today })}>
        {dates.map((date) => {
          const status = date === today ? '今日' : date === tomorrow ? '明日' : date < today ? '過去' : '';
          const format = date.slice(0, 4) === today.slice(0, 4) ? 'M月d日 (ccc)' : 'yyyy年M月d日 (ccc)';
          const label = DateTime.fromISO(date, { zone: trip.zone }).setLocale('ja').toFormat(format);
          return <option key={date} value={date}>{label}{status && ` · ${status}`}</option>;
        })}
      </select>
    </div>
    {isToday && <>
      <section className="hero" aria-labelledby="current-plan">
        <div className="hero-main">
          <p className="eyebrow"><span className="live-dot" />{info.current ? 'いまの予定' : info.recent ? '直近の完了' : 'いまの予定'}</p>
          <h2 id="current-plan">{context?.title ?? '進行中の予定はありません'}</h2>
          {context?.place && <p className="location"><MapPin size={16} aria-hidden="true" />{context.place}</p>}
          {realCurrent && <p className="hero-actual"><Check size={16} aria-hidden="true" />{actualText(realCurrent, trip.zone, formatTime)}</p>}
          {info.current?.category === 'transit' && <Boarding item={info.current} formatTime={formatTime} />}
        </div>
        {info.next && <div className="hero-deadline">
          <div><Clock3 size={18} aria-hidden="true" />出発期限</div>
          <strong>{deadline ? formatTime(deadline) : '未確認'}</strong>
          {info.overdue ? <span>出発期限を過ぎています</span> : info.remaining !== null ? <span>出発まであと {info.remaining} 分</span> : null}
        </div>}
      </section>
      {next && <section className="panel next-panel" aria-labelledby="next-heading">
        <div className="section-top"><span className="section-icon"><Footprints size={18} aria-hidden="true" /></span><h2 id="next-heading">次にすること</h2></div>
        <h3>{nextLabel(next)}</h3>
        <p>{deadline ? `${formatTime(deadline)} までに出発` : '出発期限は未確認です。'}</p>
        <Boarding item={next} formatTime={formatTime} />
        {!next.boarding && <p className="muted">{formatTime(next.start)} 開始 · {next.title}</p>}
      </section>}
      {fixed && fixed.id !== next?.id && <section className="panel next-panel">
        <div className="section-top"><span className="section-icon"><Clock3 size={18} aria-hidden="true" /></span><h2>{fixed.boarding ? '次の定時便' : '次の固定予定'}</h2></div>
        <h3>{fixed.title}</h3>
        <p>{info.fixedFrom ? `${info.fixedFrom.place || info.fixedFrom.title}からの出発期限` : '出発期限'} · {info.fixedDeadline ? formatTime(info.fixedDeadline) : '未確認'}</p>
        <Boarding item={fixed} formatTime={formatTime} />
        {!fixed.boarding && <p className="muted">{formatTime(fixed.start)} 開始</p>}
      </section>}
      {showRecommendations && <section className="panel suggestions" aria-labelledby="nearby-heading">
        <div className="section-top"><span className="section-icon"><MapPin size={17} aria-hidden="true" /></span><h2 id="nearby-heading">今いる場所のおすすめ</h2></div>
        {context.place && <p className="muted">{context.place}の周辺</p>}
        {!related.length && <p className="muted">{nearby.length && leave === null
          ? '次の出発期限が未確認です。' : '時間内に立ち寄れる登録済みのおすすめはありません。'}</p>}
        {recommendationKinds.map((kind) => {
          const matches = related.filter(({ item }) => (item.category ?? 'sightseeing') === kind);
          if (!matches.length) return null;
          const Icon = categoryIcon[kind];
          return <div className="recommendation-group" key={kind}>
            <h3><Icon size={17} aria-hidden="true" />{recommendationLabel[kind]}</h3>
            <ul>{matches.map(({ item, timing }) => <li key={item.id}>
              <div><strong>{item.title}</strong>{item.place && <p className="muted">{item.place}</p>}
                {item.highlight && <p>{item.highlight}</p>}</div>
              <span className="muted">{formatTime(stamp(timing.start))}から {item.stay} 分</span>
            </li>)}</ul>
          </div>;
        })}
      </section>}
    </>}
    <details className="timeline" key={day} open={!isToday || undefined}>
      <summary className="timeline-summary"><CalendarDays size={20} aria-hidden="true" />
        <span>この日の旅程</span><span className="muted">{dayItems.length} 件</span><ChevronDown size={18} aria-hidden="true" />
      </summary>
      {dayItems.length === 0 ? <p className="empty">この日の予定はありません。</p> : <ol>{dayItems.map((item) => {
        const actual = trip.document.actuals[item.id];
        return <li key={item.id} className={isToday && info.current?.id === item.id ? 'timeline-current' : ''}>
          <ActivityIcon item={item} />
          <div>
            <p className="timing">{formatTime(item.start)} <ArrowDown size={13} aria-hidden="true" /> {formatTime(item.end)}</p>
            <h3>{item.title}</h3>
            <p className="muted">{categoryLabel[item.category]}{item.place ? ` · ${item.place}` : ''}</p>
            {actual && <p className="actual"><Check size={15} aria-hidden="true" />{actualText(actual, trip.zone, formatTime)}</p>}
            <Boarding item={item} formatTime={formatTime} />
          </div>
          {item.fixed && <span className="tag">時刻固定</span>}
          {isToday && info.current?.id === item.id && !item.fixed && <span className="tag active-tag">いま</span>}
        </li>;
      })}</ol>}
    </details>
  </>;
}
