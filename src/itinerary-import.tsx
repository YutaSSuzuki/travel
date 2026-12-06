import { useRef, useState } from 'react';
import { DateTime } from 'luxon';
import { Download, FileJson, Save, Upload } from 'lucide-react';
import { documentSchema, localInput } from '../shared/model.ts';
import type { Activity, Trip } from '../shared/model.ts';
import { itineraryJsonLimit, readItineraryJson } from '../shared/itinerary-json.ts';
import { ItineraryGroups } from './itinerary-groups.tsx';

export function ItineraryImport({ trip, busy, close, submit }: {
  trip: Trip; busy: boolean; close: () => void; submit: (activities: Activity[]) => void;
}) {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Activity[]>();
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const readVersion = useRef(0);

  function edit(value: string) {
    setText(value);
    setPreview(undefined);
    setError('');
  }

  async function readFile(file: File) {
    const version = ++readVersion.current;
    setReading(true);
    edit('');
    try {
      if (file.size > itineraryJsonLimit) throw new Error('JSONの容量は350 KBまでです。');
      const value = await file.text();
      if (version === readVersion.current) edit(value);
    } catch (cause) {
      if (version === readVersion.current) setError((cause as Error).message || 'ファイルを読み込めませんでした。');
    } finally {
      if (version === readVersion.current) setReading(false);
    }
  }

  function previewItinerary() {
    setError('');
    setPreview(undefined);
    try {
      const activities = readItineraryJson(text, trip.zone);
      const combined = [...trip.document.activities, ...activities];
      const result = documentSchema.safeParse({ ...trip.document, activities: combined });
      if (!result.success) {
        if (combined.length > 150) throw new Error('既存の予定と合わせて、旅行ごとに150件まで登録できます。');
        throw new Error(result.error.issues[0].message);
      }
      setPreview(activities);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  const firstDay = DateTime.now().setZone(trip.zone).plus({ days: 1 }).startOf('day');
  const nextDay = firstDay.plus({ days: 1 }).startOf('day');
  const template = JSON.stringify({
    activities: [
      { title: '庭園を散策', category: 'sightseeing', place: '架空の庭園',
        start: localInput(firstDay.plus({ hours: 9 }).toISO()!, trip.zone),
        end: localInput(firstDay.plus({ hours: 10 }).toISO()!, trip.zone) },
      { title: '市場で朝ごはん', category: 'meal', start: localInput(nextDay.plus({ hours: 8 }).toISO()!, trip.zone),
        end: localInput(nextDay.plus({ hours: 9 }).toISO()!, trip.zone), travel: 10, buffer: 5 },
    ],
  }, null, 2);
  return <section className="panel itinerary-import" aria-labelledby="import-heading">
    <div className="section-top"><FileJson size={20} aria-hidden="true" /><h2 id="import-heading">JSONを取り込む</h2></div>
    <p className="muted">ファイルを選ぶか、JSONを貼り付けてください。確認した予定をこの旅行に追加します。</p>
    <div className="actions">
      <a className="secondary" download="itinerary-template.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(template)}`}>
        <Download size={16} aria-hidden="true" />JSONひな形
      </a>
    </div>
    <form onSubmit={(event) => { event.preventDefault(); previewItinerary(); }}>
      <label>JSONファイル<input type="file" accept=".json,application/json" disabled={busy} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void readFile(file);
      }} /></label>
      <label>旅程のJSON<textarea value={text} rows={7} spellCheck={false} disabled={busy} onChange={(event) => {
        ++readVersion.current;
        setReading(false);
        edit(event.target.value);
      }} /></label>
      <div className="actions">
        <button type="submit" className="secondary" disabled={busy || reading || !text.trim()}><Upload size={16} aria-hidden="true" />内容を確認</button>
        <button type="button" className="quiet" disabled={busy} onClick={close}>戻る</button>
      </div>
    </form>
    {error && <p className="notice error" role="alert">{error}</p>}
    {preview && <div className="import-preview">
      <h3>追加する予定 {preview.length} 件</h3>
      <ItineraryGroups activities={preview} zone={trip.zone} />
      <button className="primary" type="button" disabled={busy} onClick={() => submit(preview)}><Save size={16} aria-hidden="true" />予定を追加する</button>
    </div>}
  </section>;
}
