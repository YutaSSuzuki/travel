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

function Boarding({ item, zone }: { item: Activity; zone: string }) {
  const boarding = item.boarding;
  if (!boarding) return null;
  const train = boarding.mode === 'train';
  return <dl className="boarding">
    <div><dt>{train ? '駅' : '停留所'}</dt><dd>{boarding.stop || '未確認'}</dd></div>
    <div><dt>{train ? '路線' : '系統'}</dt><dd>{boarding.line || '未確認'}</dd></div>
    <div><dt>方面</dt><dd>{boarding.direction || '未確認'}</dd></div>
    <div><dt>{train ? '番線' : '乗り場'}</dt><dd>{boarding.platform || '未確認'}</dd></div>
    <div><dt>発車</dt><dd>{dateTimeText(item.start, zone)}</dd></div>
  </dl>;
}

export function actualText(actual: Document['actuals'][string], zone: string) {
  return (['arrived', 'finished', 'skipped'] as const)
    .filter((status) => actual[status]).map((status) => `${statusLabel[status]} ${dateTimeText(actual[status]!, zone)}`).join(' ／ ');
}

function nextLabel(item: Activity) {
  if (item.boarding) return `${item.boarding.stop || item.place || item.title}の乗り場へ向かう`;
  return `${item.place || item.title}へ向かう`;
}

export function Guide({ trip, day, setDay, now }: { trip: Trip; day: string; setDay: (value: string) => void; now: string }) {
  const today = localDay(now, trip.zone);
  const isToday = day === today;
  const items = ordered(trip.document.activities);
  const days = [...new Set([today, day, ...items.flatMap((item) => {
    let cursor = DateTime.fromISO(item.start, { zone: trip.zone }).startOf('day');
    const end = DateTime.fromISO(item.end, { zone: trip.zone });
    const result: string[] = [];
    while (cursor < end && result.length < 180) {
      result.push(cursor.toISODate()!);
      cursor = cursor.plus({ days: 1 });
    }
    return result;
  })])].sort();
  const info = guide(trip.document, now, day, trip.zone, isToday);
  const dayItems = items.filter((item) => localDay(item.start, trip.zone) <= day
    && localDay(new Date(Date.parse(item.end) - 1).toISOString(), trip.zone) >= day);
  const context = info.current ?? info.recent;
  const realCurrent = context && trip.document.actuals[context.id];
  const recentlyHere = realCurrent?.finished && localDay(realCurrent.finished, trip.zone) === today;
  const showRecommendations = isToday && context && context.category !== 'transit' && (info.current || recentlyHere);
  const availability = info.current && realCurrent?.arrived
    ? Math.max(epoch(now), epoch(realCurrent.arrived) + info.current.minStay)
    : info.current ? Math.max(epoch(now), epoch(info.current.end)) : epoch(now);
  const leave = info.next ? (info.deadline ? epoch(info.deadline) : null)
    : DateTime.fromISO(now, { zone: trip.zone }).plus({ days: 1 }).startOf('day').toMillis() / 60_000;
  const nearby = showRecommendations ? trip.document.recommendations
    .filter(({ id, near }) => near === context.id && !items.some((item) => item.recommendationId === id)) : [];
  const related = nearby.flatMap((item) => {
    const timing = findRecommendation(item, availability, leave);
    return timing ? [{ item, timing }] : [];
  }).sort((a, b) => a.timing.start - b.timing.start);
  return <>
    <div className="date-row">
      <CalendarDays size={19} aria-hidden="true" />
      <label htmlFor="guide-day">表示日</label>
      <select id="guide-day" value={day} onChange={(event) => setDay(event.target.value)}>
        {days.map((date) => <option key={date} value={date}>{DateTime.fromISO(date, { zone: trip.zone }).setLocale('ja').toFormat('M月d日 (ccc)')}{date === today ? ' · 今日' : ''}</option>)}
      </select>
    </div>
    {isToday && <section className="hero" aria-labelledby="current-plan">
      <div className="hero-main">
        <p className="eyebrow"><span className="live-dot" />{info.current ? 'いまの予定' : info.recent ? '直近の完了' : 'いまの予定'}</p>
        <h2 id="current-plan">{context?.title ?? '進行中の予定はありません'}</h2>
        {context?.place && <p className="location"><MapPin size={16} aria-hidden="true" />{context.place}</p>}
        {realCurrent && <p className="hero-actual"><Check size={16} aria-hidden="true" />{actualText(realCurrent, trip.zone)}</p>}
        {info.current?.category === 'transit' && <Boarding item={info.current} zone={trip.zone} />}
      </div>
      {info.next && <div className="hero-deadline">
        <div><Clock3 size={18} aria-hidden="true" />出発期限</div>
        <strong>{clock(info.deadline, trip.zone)}</strong>
        {info.deadline && localDay(info.deadline, trip.zone) !== day && <span>{dateTimeText(info.deadline, trip.zone)}</span>}
        {info.overdue ? <span>出発期限を過ぎています</span> : info.remaining !== null ? <span>出発まであと {info.remaining} 分</span> : null}
      </div>}
    </section>}
    {(isToday ? info.next : info.current ?? info.next) && (() => {
      const next = (isToday ? info.next : info.current ?? info.next)!;
      const deadline = isToday ? info.deadline : null;
      return <section className="panel next-panel" aria-labelledby="next-heading">
        <div className="section-top"><span className="section-icon"><Footprints size={18} aria-hidden="true" /></span><h2 id="next-heading">{isToday ? '次にすること' : 'この日の最初の予定'}</h2></div>
        <h3>{nextLabel(next)}</h3>
        {isToday && <p>{deadline ? `${dateTimeText(deadline, trip.zone)} までに出発` : '出発期限は未確認です。'}</p>}
        <Boarding item={next} zone={trip.zone} />
        {!next.boarding && <p className="muted">{dateTimeText(next.start, trip.zone)} 開始 · {next.title}</p>}
      </section>;
    })()}
    {isToday && info.fixed && info.fixed.id !== info.next?.id && <section className="panel next-panel">
      <div className="section-top"><span className="section-icon"><Clock3 size={18} aria-hidden="true" /></span><h2>{info.fixed.boarding ? '次の定時便' : '次の固定予定'}</h2></div>
      <h3>{info.fixed.title}</h3>
      <p>{info.fixedFrom ? `${info.fixedFrom.place || info.fixedFrom.title}からの出発期限` : '出発期限'} · {info.fixedDeadline ? dateTimeText(info.fixedDeadline, trip.zone) : '未確認'}</p>
      <Boarding item={info.fixed} zone={trip.zone} />
      {!info.fixed.boarding && <p className="muted">{dateTimeText(info.fixed.start, trip.zone)} 開始</p>}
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
            <span className="muted">{clock(stamp(timing.start), trip.zone)}から {item.stay} 分</span>
          </li>)}</ul>
        </div>;
      })}
    </section>}
    <details className="timeline" key={day}>
      <summary className="timeline-summary"><CalendarDays size={20} aria-hidden="true" />
        <span>この日の旅程</span><span className="muted">{dayItems.length} 件</span><ChevronDown size={18} aria-hidden="true" />
      </summary>
      {dayItems.length === 0 ? <p className="empty">この日の予定はありません。</p> : <ol>{dayItems.map((item) => {
        const actual = trip.document.actuals[item.id];
        return <li key={item.id} className={info.current?.id === item.id && isToday ? 'timeline-current' : ''}>
          <ActivityIcon item={item} />
          <div>
            <p className="timing">{localDay(item.start, trip.zone) !== day && <span>{localDay(item.start, trip.zone)} </span>}{clock(item.start, trip.zone)} <ArrowDown size={13} aria-hidden="true" /> {clock(item.end, trip.zone)} {localDay(item.start, trip.zone) !== localDay(item.end, trip.zone) && <span>({localDay(item.end, trip.zone)})</span>}</p>
            <h3>{item.title}</h3>
            <p className="muted">{categoryLabel[item.category]}{item.place ? ` · ${item.place}` : ''}</p>
            {actual && <p className="actual"><Check size={15} aria-hidden="true" />{actualText(actual, trip.zone)}</p>}
            <Boarding item={item} zone={trip.zone} />
          </div>
          {item.fixed && <span className="tag">時刻固定</span>}
          {info.current?.id === item.id && isToday && !item.fixed && <span className="tag active-tag">いま</span>}
        </li>;
      })}</ol>}
    </details>
  </>;
}
