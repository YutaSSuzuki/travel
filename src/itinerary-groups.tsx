import { DateTime } from 'luxon';
import { clock, dateTimeText, localDay, ordered, categoryLabel } from '../shared/model.ts';
import type { Activity } from '../shared/model.ts';
import { ActivityIcon } from './guide.tsx';

export function ItineraryGroups({ activities, zone, edit }: {
  activities: Activity[]; zone: string; edit?: (id: string) => void;
}) {
  const groups = new Map<string, Activity[]>();
  for (const activity of ordered(activities)) {
    const date = localDay(activity.start, zone);
    const group = groups.get(date);
    if (group) group.push(activity);
    else groups.set(date, [activity]);
  }
  return <div className="date-groups">{[...groups].map(([date, items]) => <section key={date} className="itinerary-date">
    <h3><time dateTime={date}>{DateTime.fromISO(date, { zone }).setLocale('ja').toFormat('yyyy年M月d日 (ccc)')}</time></h3>
    <ul className="plain-list">{items.map((item) => <li key={item.id}>
      <ActivityIcon item={item} />
      <div><strong>{item.title}</strong><p>{clock(item.start, zone)}〜{localDay(item.end, zone) === date ? clock(item.end, zone) : dateTimeText(item.end, zone)} · {categoryLabel[item.category]}{item.place ? ` · ${item.place}` : ''}</p></div>
      {edit && <button className="secondary" onClick={() => edit(item.id)} aria-label={`${item.title}を編集`}>編集</button>}
    </li>)}</ul>
  </section>)}</div>;
}
