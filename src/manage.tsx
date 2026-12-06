import { useEffect, useState } from 'react';
import { ArrowRight, History as HistoryIcon, Mail, Sparkles, TimerReset, Undo2 } from 'lucide-react';
import { dateTimeText, difference, ordered, roleLabel } from '../shared/model.ts';
import type { Activity, Document, History, Proposal, ProposalInput, Role, Trip } from '../shared/model.ts';
import { ActualEntry } from './editor.tsx';
import { actualText } from './guide.tsx';
import { api } from './access.ts';
import { ChatGptReview } from './chatgpt.tsx';

type Run = (work: () => Promise<void>) => Promise<boolean>;
const labels: Record<string, string> = {
  title: '予定名', place: '場所', category: '種類', start: '開始', end: '終了',
  fixed: '時刻固定', priority: '優先度', shorten: '短縮可', skippable: 'スキップ可',
  minStay: '最小滞在', travel: '移動', buffer: '余裕', hours: '営業時間', boarding: '乗車情報', connections: '別の出発元からの移動',
  near: '起点', highlight: 'おすすめの内容', indoor: '屋内', stay: '滞在', outward: '行きの移動', return: '戻りの移動',
};
const category = { sightseeing: '観光', meal: '食事', stay: '宿泊', transit: '移動' };

function describe(key: string, value: unknown, zone: string, activities: Activity[]): string {
  if (value === null || value === undefined || value === '') return '未確認';
  if (key === 'start' || key === 'end') return dateTimeText(String(value), zone);
  if (key === 'category') return category[value as keyof typeof category];
  if (key === 'near') return activities.find(({ id }) => value === id)?.title ?? '予定';
  if (key === 'hours') return (value as Activity['hours']).map(({ open, close }) => `${dateTimeText(open, zone)}〜${dateTimeText(close, zone)}`).join('、') || '未確認';
  if (key === 'connections') return (value as NonNullable<Activity['connections']>).map(({ from, travel, buffer }) => {
    const origin = activities.find(({ id }) => id === from)?.title ?? '別の予定';
    return `${origin}から移動${travel}分・余裕${buffer}分`;
  }).join('、') || '未確認';
  if (key === 'boarding') {
    const { mode, stop, line, direction, platform } = value as NonNullable<Activity['boarding']>;
    return [mode === 'train' ? '電車' : 'バス', stop, line, direction, platform].map((part) => part || '未確認').join(' / ');
  }
  if (typeof value === 'boolean') return value ? 'あり' : 'なし';
  return typeof value === 'number' && key !== 'priority' ? `${value}分` : String(value);
}

function entityText(from: Record<string, unknown>, to: Record<string, unknown>, zone: string, activities: Activity[]) {
  return Object.keys(labels).filter((key) => JSON.stringify(from[key]) !== JSON.stringify(to[key])).map((key) => {
    return <li key={key}>{labels[key]}<span>{describe(key, from[key], zone, activities)} <ArrowRight size={13} aria-label="から" /> {describe(key, to[key], zone, activities)}</span></li>;
  });
}

export function Diff({ before, after, zone }: { before: Document; after: Document; zone: string }) {
  const changes = difference(before, after);
  if (!changes.activities.length && !changes.recommendations.length && !changes.actuals.length) return <p className="muted">表示項目の変更はありません。</p>;
  return <ul className="diff-list">
    {changes.activities.map(({ from, to }) => <li key={(to ?? from)!.id}>
      <strong>{(to ?? from)!.title}</strong>
      {from && to ? <ul>{entityText(from, to, zone, after.activities)}</ul> : <span>{to ? '追加' : '削除'} · {dateTimeText((to ?? from)!.start, zone)}〜{dateTimeText((to ?? from)!.end, zone)}</span>}
    </li>)}
    {changes.recommendations.map(({ from, to }) => <li key={(to ?? from)!.id}>
      <strong>寄り道候補 · {(to ?? from)!.title}</strong>
      {from && to ? <ul>{entityText(from, to, zone, after.activities)}</ul> : <span>{to ? '追加' : '削除'}</span>}
    </li>)}
    {changes.actuals.map(({ title, from, to }, index) => <li key={index}><strong>実績 · {title}</strong>
      <span>{from ? actualText(from, zone) : '記録なし'} <ArrowRight size={13} aria-label="から" /> {to ? actualText(to, zone) : '記録なし'}</span>
    </li>)}
  </ul>;
}

export function Adjustments({ trip, anchor, setAnchor, proposal, proposalMessage, compute, apply, record, busy }: {
  trip: Trip; anchor: string; setAnchor: (anchor: string) => void; proposal?: Proposal; proposalMessage?: string;
  compute: (input: ProposalInput) => void; apply: (index: number) => void;
  record: Parameters<typeof ActualEntry>[0]['record']; busy: boolean;
}) {
  const [mode, setMode] = useState<ProposalInput['mode']>('delta');
  const activities = ordered(trip.document.activities);
  if (!activities.length) return <section className="panel"><h2>修正案</h2><p className="empty">修正案を作るには、先に予定を登録してください。</p></section>;
  return <>
    <section className="panel">
      <div className="section-top"><TimerReset size={21} /><h2>修正案を作る</h2></div>
      <form onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        compute({ anchorId: anchor, mode, ...(mode === 'delta' ? { delta: Number(data.get('delta')) } : mode === 'ai' ? { prompt: String(data.get('prompt')) } : {}) });
      }}>
        <div className="form-grid">
          <label>起点となる予定<select value={anchor} disabled={busy} onChange={(event) => setAnchor(event.target.value)} required>
            {activities.map(({ id, title, start }) => <option key={id} value={id}>{dateTimeText(start, trip.zone)} · {title}</option>)}
          </select></label>
          <label>計算方法<select value={mode} onChange={(event) => setMode(event.target.value as ProposalInput['mode'])}>
            <option value="delta">遅れ・早まりの分数を入力</option>
            <option value="actual">記録済みの実績で再計算</option>
            <option value="ai">自由文でAIに相談</option>
          </select></label>
          {mode === 'delta' && <label>変化（正の数は遅れ、負の数は早まり）<input type="number" name="delta" min={-720} max={720} defaultValue={15} required /></label>}
        </div>
        {mode === 'ai' && <label>相談内容<textarea name="prompt" maxLength={400} placeholder="雨なので屋内に寄りたい" required />
          <span className="muted">相談内容と登録済み候補の一部を OpenAI に送信します。</span></label>}
        <button className="primary" disabled={busy}>{mode === 'ai' ? <Sparkles size={16} /> : <TimerReset size={16} />}修正案を作る</button>
      </form>
    </section>
    {proposal && <section className="panel" aria-live="polite">
      <h2>計算結果</h2>
      {proposalMessage && <p className="notice">{proposalMessage}</p>}
      {proposal.issues.map((issue) => <p className="notice" key={issue}>{issue}</p>)}
      {proposal.unconfirmed.length > 0 && <details className="unconfirmed"><summary>未確認の情報 ({proposal.unconfirmed.length})</summary>
        <ul>{proposal.unconfirmed.map((issue) => <li key={issue}>{issue}</li>)}</ul>
      </details>}
      {proposal.candidates.map((candidate, index) => <article className="candidate" key={index}>
        <h3>{candidate.label}</h3>
        <p>{candidate.reason}</p>
        <Diff before={trip.document} after={candidate.document} zone={trip.zone} />
        <button className="primary" disabled={busy || !proposal.id} onClick={() => {
          if (window.confirm('この修正案を共有旅程に反映しますか？')) apply(index);
        }}>この案を採用</button>
      </article>)}
    </section>}
    <ChatGptReview trip={trip} anchor={anchor} proposal={proposal} />
    <ActualEntry key={anchor} trip={trip} anchor={anchor} busy={busy} record={record} />
  </>;
}

const kinds = { edit: '旅程編集', actual: '実績', proposal: '修正案を採用', undo: '取り消し' };

export function HistoryView({ trip, busy, run, change }: { trip: Trip; busy: boolean; run: Run; change: (value: Trip) => void }) {
  const [items, setItems] = useState<History[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [undone, setUndone] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  async function fetchPage(before?: number) {
    return api<{ items: History[]; next: number | null; undone: number[] }>(`trips/${trip.id}/history${before ? `?before=${before}` : ''}`);
  }
  useEffect(() => {
    let active = true;
    setLoading(true);
    void run(async () => {
      const data = await fetchPage();
      if (active) { setItems(data.items); setNext(data.next); setUndone(data.undone); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [trip.id, trip.version]);
  return <section className="panel">
    <div className="section-top"><HistoryIcon size={20} /><h2>変更履歴</h2></div>
    {!items.length && <p className="empty">{loading ? '履歴を取得しています。' : '反映された変更はありません。'}</p>}
    {items.map((item) => <article key={item.version} className="history-entry">
      <div className="section-heading"><h3>{kinds[item.kind]}{item.undoTarget ? ` · 版 ${item.undoTarget}` : ''}</h3>
        <span className="tag">版 {item.version}</span></div>
      <p className="muted">{dateTimeText(item.at, trip.zone)} · {item.actor}</p>
      <details><summary>変更内容を表示</summary><Diff before={item.before} after={item.after} zone={trip.zone} /></details>
      {undone.includes(item.version) && <p className="muted">取り消し済み</p>}
      {trip.role === 'organizer' && item.kind !== 'undo' && !undone.includes(item.version) && <button className="secondary" disabled={busy}
        onClick={() => {
          if (window.confirm('この変更を取り消しますか？')) void run(async () => {
            change(await api<Trip>(`trips/${trip.id}/undo`, 'POST', { version: trip.version, target: item.version }));
          });
        }}><Undo2 size={16} />この変更を取り消す</button>}
    </article>)}
    {next && <button disabled={busy} className="secondary" onClick={() => void run(async () => {
      const data = await fetchPage(next);
      setItems([...items, ...data.items]); setNext(data.next); setUndone(data.undone);
    })}>さらに表示</button>}
  </section>;
}

type Member = { email: string; role: Role };
export function Members({ trip, busy, run }: { trip: Trip; busy: boolean; run: Run }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState('');
  async function refresh() {
    const result = await api<{ members: Member[]; emailEnabled: boolean }>(`trips/${trip.id}/members`);
    setMembers(result.members); setEnabled(result.emailEnabled);
  }
  useEffect(() => { void run(refresh); }, [trip.id]);
  async function save(email: string, role: Role, notify: boolean) {
    const result = await api<{ delivery: string }>(`trips/${trip.id}/members`, 'POST', { email, role, notify });
    setMessage(result.delivery === 'sent' ? '招待メールを受け付けました。' : result.delivery === 'failed'
      ? '権限を登録しましたが、招待メールの送信に失敗しました。同じメールアドレスを入力して再送できます。'
      : '権限を登録しました。旅行のURLを同行者に共有できます。');
    await refresh();
  }
  return <section className="panel">
    <div className="section-top"><Mail size={20} /><h2>招待と権限</h2></div>
    <p className="muted">{enabled ? '同行者は招待されたメールアドレスでログインします。' : '招待通知メールは未設定です。権限を登録すると、この旅行のURLを共有できます。'}</p>
    <form onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      void run(async () => { await save(String(data.get('email')), String(data.get('role')) as Role, enabled); form.reset(); });
    }}>
      <div className="form-grid">
        <label>招待するメールアドレス<input type="email" name="email" maxLength={254} required /></label>
        <label>招待する役割<select name="role" defaultValue="viewer"><option value="viewer">閲覧者</option><option value="editor">編集者</option></select></label>
      </div>
      <button className="primary" disabled={busy}><Mail size={16} />{enabled ? '招待を送る' : '招待を登録'}</button>
    </form>
    {message && <p className="notice" role="status">{message}</p>}
    <ul className="plain-list member-list">{members.map((member) => <li key={member.email}>
      <div><strong>{member.email}</strong><p>{roleLabel[member.role]}</p></div>
      {member.role !== 'organizer' && <div className="actions">
        <select value={member.role} disabled={busy} aria-label={`${member.email}の役割`}
          onChange={(event) => { const role = event.target.value as Role; void run(() => save(member.email, role, false)); }}>
          <option value="viewer">閲覧者</option><option value="editor">編集者</option>
        </select>
        <button className="danger" disabled={busy} aria-label={`${member.email}の権限を取り消す`} onClick={() => {
          if (window.confirm('この同行者のアクセス権を取り消しますか？')) void run(async () => {
            await api(`trips/${trip.id}/members`, 'DELETE', { email: member.email });
            setMessage('アクセス権を取り消しました。'); await refresh();
          });
        }}>取り消す</button>
      </div>}
    </li>)}</ul>
  </section>;
}
