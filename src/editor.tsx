import { useState } from 'react';
import type { FormEvent } from 'react';
import { DateTime } from 'luxon';
import { CalendarClock, Coffee, FileJson, Plus, Save, Trash2 } from 'lucide-react';
import { activitySchema, categories, categoryLabel, localInput, ordered, parseLocal, recommendationKinds, recommendationLabel, recommendationSchema, statusLabel } from '../shared/model.ts';
import type { Activity, Actual, Recommendation, Trip } from '../shared/model.ts';
import { actualText } from './guide.tsx';
import { ItineraryGroups } from './itinerary-groups.tsx';
import { ItineraryImport } from './itinerary-import.tsx';
import { api } from './access.ts';

type Props = { trip: Trip; busy: boolean; run: (work: () => Promise<void>) => Promise<boolean>; change: (trip: Trip) => void };
const value = (form: FormData, key: string) => String(form.get(key) ?? '');
const optionalNumber = (form: FormData, key: string) => value(form, key) === '' ? null : Number(value(form, key));
const checked = (form: FormData, key: string) => form.has(key);

function FormHours({ hours, zone }: { hours: Activity['hours']; zone: string }) {
  const [count, setCount] = useState(Math.max(1, hours.length));
  return <fieldset className="hours">
    <legend>営業時間</legend>
    {Array.from({ length: count }, (_, index) => <div className="form-grid" key={index}>
      <label>営業開始 {index + 1}<input name="open" type="datetime-local" defaultValue={hours[index] ? localInput(hours[index].open, zone) : ''} /></label>
      <label>営業終了 {index + 1}<input name="close" type="datetime-local" defaultValue={hours[index] ? localInput(hours[index].close, zone) : ''} /></label>
    </div>)}
    <div className="actions">{count < 20 && <button type="button" className="quiet" onClick={() => setCount(count + 1)}><Plus size={16} />時間帯を追加</button>}
      {count > 1 && <button type="button" className="quiet" onClick={() => setCount(count - 1)}>最後の時間帯を削除</button>}</div>
  </fieldset>;
}

function readHours(form: FormData, zone: string, previous: Activity['hours']) {
  return form.getAll('open').flatMap((open, index) => {
    const close = String(form.getAll('close')[index] ?? '');
    if (!open && !close) return [];
    if (!open || !close) throw new Error('営業時間の開始と終了を両方入力してください。');
    return [{ open: parseLocal(String(open), zone, previous[index]?.open), close: parseLocal(close, zone, previous[index]?.close) }];
  });
}

function AlternativeLegs({ item, activities }: { item?: Activity; activities: Activity[] }) {
  const connections = item?.connections ?? [];
  const [count, setCount] = useState(connections.length);
  const origins = ordered(activities).filter(({ id }) => id !== item?.id);
  return <fieldset className="hours">
    <legend>別の出発元からの移動</legend>
    <p className="muted">途中の予定をスキップする場合に使う、確認済みの移動時間を登録できます。</p>
    {Array.from({ length: count }, (_, index) => <div key={index} className="form-grid alt-leg">
      <label>代替の出発元 {index + 1}<select required name="legFrom" defaultValue={connections[index]?.from ?? ''}>
        <option value="">予定を選択</option>
        {connections[index] && !origins.some(({ id }) => id === connections[index].from)
          && <option value={connections[index].from}>削除済みの予定</option>}
        {origins.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select></label>
      <Numeric label="代替の移動（分）" name="legTravel" initial={connections[index]?.travel} required />
      <Numeric label="代替の余裕（分）" name="legBuffer" initial={connections[index]?.buffer} required />
    </div>)}
    <div className="actions">
      {count < 20 && count < origins.length && <button type="button" className="quiet" onClick={() => setCount(count + 1)}><Plus size={16} />出発元を追加</button>}
      {count > 0 && <button type="button" className="quiet" onClick={() => setCount(count - 1)}>最後の出発元を削除</button>}
    </div>
  </fieldset>;
}

function ActivityForm({ item, trip, busy, close, remove, submit }: {
  item?: Activity; trip: Trip; busy: boolean; close: () => void;
  remove: (id: string) => void; submit: (form: () => Activity) => void;
}) {
  const [mode, setMode] = useState(item?.boarding?.mode ?? '');
  const [category, setCategory] = useState<Activity['category']>(item?.category ?? 'sightseeing');
  const defaultStart = DateTime.now().setZone(trip.zone).startOf('hour').plus({ hours: 1 });
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    submit(() => activitySchema.parse({
      id: item?.id ?? crypto.randomUUID(),
      title: value(form, 'title'), place: value(form, 'place'), category,
      start: parseLocal(value(form, 'start'), trip.zone, item?.start), end: parseLocal(value(form, 'end'), trip.zone, item?.end),
      fixed: Boolean(mode) || checked(form, 'fixed'), priority: Number(value(form, 'priority')),
      shorten: checked(form, 'shorten'), skippable: checked(form, 'skippable'),
      minStay: Number(value(form, 'minStay')), travel: optionalNumber(form, 'travel'), buffer: optionalNumber(form, 'buffer'),
      connections: form.has('legFrom') ? form.getAll('legFrom').map((from, index) => ({
        from: String(from), travel: Number(form.getAll('legTravel')[index]), buffer: Number(form.getAll('legBuffer')[index]),
      })) : undefined,
      hours: readHours(form, trip.zone, item?.hours ?? []),
      boarding: category === 'transit' && mode ? {
        mode, stop: value(form, 'stop'), line: value(form, 'line'), direction: value(form, 'direction'), platform: value(form, 'platform'),
      } : null,
      recommendationId: item?.recommendationId,
    }));
  };
  return <form className="panel editor-form" onSubmit={onSubmit}>
    <h2>{item ? '予定を編集' : '予定を追加'}</h2>
    <fieldset disabled={busy}>
      <div className="form-grid">
        <label>予定名<input name="title" maxLength={100} required defaultValue={item?.title} /></label>
        <label>場所<input name="place" maxLength={100} defaultValue={item?.place} /></label>
        <label>種類<select name="category" value={category} onChange={(event) => {
          const next = event.target.value as Activity['category']; setCategory(next);
          if (next !== 'transit') setMode('');
        }}>{categories.map((option) => <option key={option} value={option}>{categoryLabel[option]}</option>)}</select></label>
        {category === 'transit' && <label>乗車情報<select name="mode" value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
          <option value="">登録しない</option><option value="train">電車</option><option value="bus">バス</option>
        </select></label>}
        <label>{mode ? '発車日時' : '開始日時'}<input required name="start" type="datetime-local" defaultValue={item ? localInput(item.start, trip.zone) : localInput(defaultStart.toISO()!, trip.zone)} /></label>
        <label>{mode ? '到着予定日時' : '終了日時'}<input required name="end" type="datetime-local" defaultValue={item ? localInput(item.end, trip.zone) : localInput(defaultStart.plus({ minutes: 30 }).toISO()!, trip.zone)} /></label>
        {mode && <>
          <label>{mode === 'train' ? '駅名' : '停留所'}<input name="stop" maxLength={100} defaultValue={item?.boarding?.stop} /></label>
          <label>{mode === 'train' ? '路線' : '系統'}<input name="line" maxLength={100} defaultValue={item?.boarding?.line} /></label>
          <label>方面<input name="direction" maxLength={100} defaultValue={item?.boarding?.direction} /></label>
          <label>{mode === 'train' ? '番線' : '乗り場'}<input name="platform" maxLength={100} placeholder="未確認" defaultValue={item?.boarding?.platform} /></label>
        </>}
        <Numeric label="この予定までの移動（分）" name="travel" initial={item?.travel} />
        <Numeric label="この予定の余裕（分）" name="buffer" initial={item?.buffer} />
        <Numeric label="最小滞在（分）" name="minStay" initial={item?.minStay ?? 0} required />
        <label>優先度<select name="priority" defaultValue={item?.priority ?? 3}>
          {[1, 2, 3, 4, 5].map((number) => <option key={number} value={number}>{number}{number === 5 ? '（高）' : number === 1 ? '（低）' : ''}</option>)}
        </select></label>
      </div>
      <div className="checkboxes">
        <label><input name="fixed" type="checkbox" defaultChecked={item?.fixed} />時刻固定</label>
        <label><input name="shorten" type="checkbox" defaultChecked={item?.shorten} />短縮可</label>
        <label><input name="skippable" type="checkbox" defaultChecked={item?.skippable} />スキップ可</label>
      </div>
      <AlternativeLegs item={item} activities={trip.document.activities} />
      <FormHours hours={item?.hours ?? []} zone={trip.zone} />
    </fieldset>
    <div className="actions">
      <button type="submit" className="primary" disabled={busy}><Save size={16} />予定を保存</button>
      <button type="button" className="secondary" onClick={close}>閉じる</button>
      {item && <button type="button" className="danger" disabled={busy} onClick={() => remove(item.id)}><Trash2 size={16} />予定を削除</button>}
    </div>
  </form>;
}

function Numeric({ label, name, initial, required = false }: { label: string; name: string; initial?: number | null; required?: boolean }) {
  return <label>{label}<input name={name} type="number" min={name === 'stay' ? 1 : 0} max={1440}
    defaultValue={initial ?? ''} placeholder={required ? undefined : '未確認'} required={required} /></label>;
}

function RecommendationForm({ item, trip, busy, close, submit, remove }: {
  item?: Recommendation; trip: Trip; busy: boolean; close: () => void;
  submit: (form: () => Recommendation) => void; remove: (id: string) => void;
}) {
  return <form className="panel editor-form" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    submit(() => recommendationSchema.parse({
      id: item?.id ?? crypto.randomUUID(), title: value(form, 'title'), near: value(form, 'near'),
      category: value(form, 'category'), place: value(form, 'place'), highlight: value(form, 'highlight'),
      stay: Number(value(form, 'stay')), outward: optionalNumber(form, 'outward'), return: optionalNumber(form, 'return'),
      indoor: checked(form, 'indoor'), hours: readHours(form, trip.zone, item?.hours ?? []),
    }));
  }}>
    <h2>{item ? '寄り道候補を編集' : '寄り道候補を追加'}</h2>
    <fieldset disabled={busy}>
      <div className="form-grid">
        <label>候補名<input name="title" maxLength={100} required defaultValue={item?.title} /></label>
        <label>種類<select name="category" defaultValue={item?.category ?? 'sightseeing'}>
          {recommendationKinds.map((kind) => <option key={kind} value={kind}>{recommendationLabel[kind]}</option>)}
        </select></label>
        <label>店名・場所<input name="place" maxLength={100} defaultValue={item?.place} /></label>
        <label>おすすめの食べ物・見どころ<input name="highlight" maxLength={180} defaultValue={item?.highlight} /></label>
        <label>出発して戻る予定<select name="near" defaultValue={item?.near} required>
          {ordered(trip.document.activities).map((activity) => <option key={activity.id} value={activity.id}>{activity.title}</option>)}
        </select></label>
        <Numeric label="必要な滞在（分）" name="stay" required initial={item?.stay ?? 10} />
        <Numeric label="行きの移動（分）" name="outward" initial={item?.outward} />
        <Numeric label="戻りの移動（分）" name="return" initial={item?.return} />
      </div>
      <div className="checkboxes"><label><input name="indoor" type="checkbox" defaultChecked={item?.indoor} />屋内</label></div>
      <FormHours hours={item?.hours ?? []} zone={trip.zone} />
    </fieldset>
    <div className="actions">
      <button type="submit" className="primary" disabled={busy}><Save size={16} />寄り道候補を保存</button>
      <button type="button" className="secondary" onClick={close}>閉じる</button>
      {item && <button type="button" className="danger" disabled={busy} onClick={() => remove(item.id)}><Trash2 size={16} />候補を削除</button>}
    </div>
  </form>;
}

export function Editor({ trip, busy, run, change }: Props) {
  const [open, setOpen] = useState<{ type: 'activity' | 'recommendation' | 'import'; id?: string }>();
  const close = () => setOpen(undefined);
  async function persist(activities: Activity[], recommendations: Recommendation[]) {
    change(await api<Trip>(`trips/${trip.id}`, 'PUT', { version: trip.version, activities, recommendations }));
    close();
  }
  if (open?.type === 'import') return <ItineraryImport trip={trip} busy={busy} close={close}
    submit={(activities) => void run(() => persist([...trip.document.activities, ...activities], trip.document.recommendations))} />;
  if (open?.type === 'activity') {
    const item = trip.document.activities.find(({ id }) => id === open.id);
    return <ActivityForm trip={trip} item={item} busy={busy} close={close}
      submit={(draft) => void run(async () => {
        const activity = draft();
        const list = item ? trip.document.activities.map((entry) => entry.id === item.id ? activity : entry) : [...trip.document.activities, activity];
        await persist(list, trip.document.recommendations);
      })}
      remove={(id) => { if (window.confirm('この予定を削除しますか？')) void run(() => persist(
        trip.document.activities.filter((entry) => entry.id !== id), trip.document.recommendations,
      )); }} />;
  }
  if (open?.type === 'recommendation') {
    const item = trip.document.recommendations.find(({ id }) => id === open.id);
    return <RecommendationForm trip={trip} item={item} busy={busy} close={close}
      submit={(draft) => void run(async () => {
        const recommendation = draft();
        const list = item ? trip.document.recommendations.map((entry) => entry.id === item.id ? recommendation : entry) : [...trip.document.recommendations, recommendation];
        await persist(trip.document.activities, list);
      })}
      remove={(id) => { if (window.confirm('この寄り道候補を削除しますか？')) void run(() => persist(
        trip.document.activities, trip.document.recommendations.filter((entry) => entry.id !== id),
      )); }} />;
  }
  return <>
    <section className="panel itinerary-editor">
      <div className="section-heading"><div className="section-top"><CalendarClock size={20} /><h2>予定</h2></div>
        <div className="actions">
          <button className="secondary" onClick={() => setOpen({ type: 'import' })}><FileJson size={17} aria-hidden="true" />JSONを取り込む</button>
          <button className="primary" onClick={() => setOpen({ type: 'activity' })}><Plus size={17} />予定を追加</button>
        </div>
      </div>
      <p className="muted">時刻は {trip.zone}。移動と余裕は、各予定に着く前の時間です。</p>
      {!trip.document.activities.length && <p className="empty">最初の予定を追加してください。</p>}
      <ItineraryGroups activities={trip.document.activities} zone={trip.zone}
        edit={(id) => setOpen({ type: 'activity', id })} />
    </section>
    <section className="panel">
      <div className="section-heading"><div className="section-top"><Coffee size={20} /><h2>寄り道候補</h2></div>
        <button className="secondary" disabled={!trip.document.activities.length} onClick={() => setOpen({ type: 'recommendation' })}><Plus size={17} />候補を追加</button>
      </div>
      {!trip.document.recommendations.length && <p className="empty">登録された寄り道候補はありません。</p>}
      <ul className="plain-list">{trip.document.recommendations.map((item) => <li key={item.id}>
        <div><strong>{item.title}</strong><p>{recommendationLabel[item.category ?? 'sightseeing']} · {item.stay} 分 · {item.indoor ? '屋内' : '屋外'}</p></div>
        <button className="secondary" onClick={() => setOpen({ type: 'recommendation', id: item.id })} aria-label={`${item.title}を編集`}>編集</button>
      </li>)}</ul>
    </section>
  </>;
}

export function ActualEntry({ trip, busy, anchor, record }: {
  trip: Trip; busy: boolean; anchor: string; record: (activity: string, actual: () => Actual) => void;
}) {
  const item = trip.document.activities.find(({ id }) => id === anchor);
  const actual = trip.document.actuals[anchor];
  if (!item) return null;
  return <section className="panel">
    <h2>実績を記録</h2>
    {actual && <p className="actual">{actualText(actual, trip.zone)}</p>}
    {(!actual?.finished && !actual?.skipped) && <form onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      record(anchor, () => ({
        status: value(form, 'status') as Actual['status'],
        at: value(form, 'at') ? parseLocal(value(form, 'at'), trip.zone) : new Date().toISOString(),
      }));
    }}>
      <div className="form-grid">
        <label>実績<select name="status" defaultValue={actual?.arrived ? 'finished' : 'arrived'}>
          {(['arrived', 'finished', 'skipped'] as const).filter((status) => !(status === 'arrived' && actual?.arrived) && !(status === 'skipped' && item.fixed))
            .map((status) => <option key={status} value={status}>{statusLabel[status]}</option>)}
        </select></label>
        <label>実績日時（空欄なら現在時刻）<input type="datetime-local" name="at" /></label>
      </div>
      <button disabled={busy} className="secondary">実績を記録して計算</button>
    </form>}
  </section>;
}
