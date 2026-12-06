import { useMemo, useState } from 'react';
import { Clipboard, ExternalLink, MessageSquare } from 'lucide-react';
import { categoryLabel, clock, localDay, ordered, statusLabel } from '../shared/model.ts';
import type { Activity, Candidate, Proposal, Trip } from '../shared/model.ts';

function consultation(trip: Trip, anchor: string, request: string, candidate?: Candidate) {
  const time = (value: string) => `${localDay(value, trip.zone)} ${clock(value, trip.zone)}`;
  const travel = (minutes: number | null) => minutes === null ? '未確認' : `${minutes}分`;
  const activities = ordered(trip.document.activities);
  const start = Math.max(0, activities.findIndex(({ id }) => id === anchor));
  const relevant = activities.slice(start);
  const consultationLine = (item: Activity) => {
    const actual = trip.document.actuals[item.id];
    const events = actual ? (['arrived', 'finished', 'skipped'] as const).flatMap((status) => {
      const at = actual[status];
      return at ? [`${statusLabel[status]} ${time(at)}`] : [];
    }) : [];
    const hours = item.hours.map(({ open, close }) => `${time(open)}〜${time(close)}`).join('、');
    return [
      `- ${time(item.start)}〜${time(item.end)} ${item.title}${item.place ? `（${item.place}）` : ''}`,
      `${categoryLabel[item.category]}${item.fixed ? '・時刻固定' : ''}`,
      `移動 ${travel(item.travel)}・余裕 ${travel(item.buffer)}・最小滞在 ${item.minStay}分`,
      `短縮${item.shorten ? '可' : '不可'}・スキップ${item.skippable ? '可' : '不可'}`,
      ...(hours ? [`営業時間 ${hours}`] : []),
      ...(events.length ? [`実績 ${events.join('、')}`] : []),
    ].join(' / ');
  };
  const proposed = candidate && (() => {
    const originals = new Map(relevant.map((item) => [item.id, item]));
    const proposedIds = new Set(candidate.document.activities.map(({ id }) => id));
    const skipped = relevant.filter(({ id }) => !proposedIds.has(id)).map(({ title }) => `- スキップ候補 ${title}`);
    const changes = ordered(candidate.document.activities).flatMap((item) => {
      const previous = originals.get(item.id);
      if (!previous) {
        return activities.some(({ id }) => id === item.id) ? [] : [`- 追加 ${item.title} ${time(item.start)}〜${time(item.end)}`];
      }
      const before = `${time(previous.start)}〜${time(previous.end)}`;
      const after = `${time(item.start)}〜${time(item.end)}`;
      const changes: string[] = [];
      if (before !== after) changes.push(`${before} → ${after}`);
      if (previous.travel !== item.travel || previous.buffer !== item.buffer) {
        changes.push(`移動 ${travel(previous.travel)} → ${travel(item.travel)}、余裕 ${travel(previous.buffer)} → ${travel(item.buffer)}`);
      }
      return changes.length ? [`- ${item.title} ${changes.join(' / ')}`] : [];
    });
    return ['【相談したい修正案】', candidate.label, candidate.reason, ...changes, ...skipped];
  })();
  return [
    '旅行中の旅程について相談します。時刻固定の予約・便と記録済みの実績を保ち、移動・余裕・最小滞在を考慮してください。',
    '確認できない経路・営業時間・便は未確認とし、変更した時刻と理由を日本語で短くまとめてください。',
    `タイムゾーン ${trip.zone}`,
    '',
    '【相談したいこと】',
    request.trim() || (candidate ? 'この修正案で無理がないか確認し、必要なら修正案を示してください。' : 'この旅程の調整案を示してください。'),
    '',
    '【起点からの現在の旅程】',
    ...relevant.map(consultationLine),
    ...(proposed ? ['', ...proposed] : []),
  ].join('\n');
}

export function ChatGptReview({ trip, anchor, proposal }: { trip: Trip; anchor: string; proposal?: Proposal }) {
  const [selection, setSelection] = useState('');
  const [request, setRequest] = useState('');
  const [edit, setEdit] = useState<{ source: string; text: string }>();
  const [feedback, setFeedback] = useState('');
  const candidates = proposal?.baseVersion === trip.version ? proposal.candidates : [];
  const source = selection && (selection === 'trip' || candidates[Number(selection)]) ? selection : candidates.length ? '0' : 'trip';
  const chosen = source === 'trip' ? undefined : candidates[Number(source)];
  const generated = useMemo(() => consultation(trip, anchor, request, chosen), [trip, anchor, request, chosen]);
  const text = edit?.source === generated ? edit.text : generated;

  return <details className="panel chatgpt-review">
    <summary className="section-top"><MessageSquare size={19} aria-hidden="true" />ChatGPTに相談する</summary>
    <p className="muted">旅程や修正案の相談文をコピーして、ChatGPTに貼り付けられます。</p>
    <div className="form-grid">
      {candidates.length > 0 && <label>相談する修正案<select value={source} onChange={(event) => {
        setSelection(event.target.value); setFeedback('');
      }}>
        {candidates.map(({ label }, index) => <option key={index} value={index}>{label}</option>)}
        <option value="trip">現在の旅程のみ</option>
      </select></label>}
      <label>追加で伝える希望<input value={request} onChange={(event) => {
        setRequest(event.target.value); setFeedback('');
      }} maxLength={400} placeholder="例　雨なので屋内で過ごしたい" /></label>
    </div>
    <label className="consultation-text">コピーする相談文<textarea rows={7} value={text} onChange={(event) => {
      setEdit({ source: generated, text: event.target.value }); setFeedback('');
    }} /></label>
    <div className="actions">
      <button type="button" className="primary" disabled={!text.trim()} onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setFeedback('相談文をコピーしました。ChatGPTに貼り付けてください。');
        } catch {
          setFeedback('相談文の欄からテキストを選択してコピーしてください。');
        }
      }}><Clipboard size={16} aria-hidden="true" />相談文をコピー</button>
      <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer" className="secondary">ChatGPTを開く<ExternalLink size={15} aria-hidden="true" /></a>
    </div>
    {feedback && <p role="status">{feedback}</p>}
  </details>;
}
