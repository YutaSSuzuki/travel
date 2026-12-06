import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowRight, CalendarDays, CircleHelp, Clipboard, Compass, History as HistoryIcon, LogOut, Map, Pencil, Plus, RefreshCw, TimerReset, Users, WifiOff } from 'lucide-react';
import { ZodError } from 'zod';
import { canEdit, dateTimeText, localDay, ordered, roleLabel } from '../shared/model.ts';
import type { Actual, Proposal, ProposalInput, Trip, TripItem } from '../shared/model.ts';
import { guide } from '../shared/schedule.ts';
import { ApiFailure, api, configure, eraseTrips, identityKey, loginDemo, logout, offlineTrips, readTrip, remember, sendOtp, storeTrip, storedIdentity, verifyOtp } from './access.ts';
import type { Config } from './access.ts';
import { Guide } from './guide.tsx';
import { Editor } from './editor.tsx';
import { Adjustments, HistoryView, Members } from './manage.tsx';
import './style.css';

const requestedId = location.pathname.match(/^\/trip\/([^/]+)\/?$/)?.[1];
const goTrip = (id: string) => location.assign(`/trip/${id}`);
const messageOf = (error: unknown) => error instanceof ZodError ? error.issues[0].message
  : error instanceof TypeError ? '通信に失敗しました。接続を確認してください。'
    : error instanceof Error ? error.message : '処理に失敗しました。';

function Login({ config, busy, run, ready }: { config?: Config; busy: boolean; run: (work: () => Promise<void>) => Promise<boolean>; ready: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  return <section className="panel welcome">
    <span className="welcome-icon"><Compass size={30} aria-hidden="true" /></span>
    <h1>旅のしおり</h1>
    <p>{requestedId ? '招待されたメールアドレスでログインすると、旅程が表示されます。' : '予定、出発時刻、同行者との変更をひとつの場所で確認。'}</p>
    {config?.mode === 'demo' && <>
      <h2>架空アカウントで試す</h2>
      <div className="demo-grid">{config.users.map((user) => <button disabled={busy} className="secondary" key={user.email}
        onClick={() => void run(async () => { await loginDemo(user.email); await ready(); })}>
        {user.label}<ArrowRight size={16} aria-hidden="true" />
      </button>)}</div>
    </>}
    {config?.mode === 'supabase' && <form onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void run(async () => {
        if (sent) { await verifyOtp(email, String(form.get('otp')).trim()); await ready(); }
        else { await sendOtp(email.trim()); setSent(true); }
      });
    }}>
      <label>メールアドレス<input type="email" required value={email} autoComplete="email" readOnly={sent} onChange={(event) => setEmail(event.target.value)} /></label>
      {sent && <label>メールで受け取ったコード<input name="otp" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" /></label>}
      <div className="actions">
        <button disabled={busy} className="primary">{sent ? 'コードを確認' : '確認コードを送る'}</button>
        {sent && <button className="secondary" type="button" onClick={() => setSent(false)}>入力し直す</button>}
      </div>
    </form>}
    {config?.mode === 'unconfigured' && <p className="notice">ログインの設定が必要です。</p>}
  </section>;
}

function TripList({ items, offline, busy, run }: { items: TripItem[]; offline: boolean; busy: boolean; run: (work: () => Promise<void>) => Promise<boolean> }) {
  const [create, setCreate] = useState(false);
  return <>
    <div className="list-header">
      <h1>参加中の旅行</h1>
      {!offline && <button className="primary" onClick={() => setCreate(!create)}><Plus size={18} />旅行を作る</button>}
    </div>
    {create && !offline && <form className="panel" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void run(async () => {
        const trip = await api<Trip>('trips', 'POST', { title: data.get('title'), zone: data.get('zone') });
        goTrip(trip.id);
      });
    }}>
      <h2>新しい旅行</h2>
      <div className="form-grid">
        <label>旅行名<input name="title" required maxLength={100} /></label>
        <label>旅行先のタイムゾーン<input name="zone" required defaultValue="Asia/Tokyo" placeholder="Asia/Tokyo" /></label>
      </div>
      <button disabled={busy} className="primary">作成</button>
    </form>}
    {items.length === 0 && <p className="panel empty">{offline ? 'この端末に保存された旅程はありません。' : '参加中の旅行はありません。招待された旅行のURLを開くか、新しい旅行を作成してください。'}</p>}
    <ul className="trip-list">{items.map((trip) => <li key={trip.id}>
      <a href={`/trip/${trip.id}`}><span className="section-icon"><Map size={21} /></span>
        <span><strong>{trip.title}</strong><small>{roleLabel[trip.role]} · {trip.zone}</small></span>
        <ArrowRight size={19} aria-hidden="true" />
      </a>
    </li>)}</ul>
  </>;
}

const tabs = [
  { id: 'guide', title: '当日の案内', icon: CalendarDays },
  { id: 'edit', title: '旅程編集', icon: Pencil },
  { id: 'adjust', title: '修正案', icon: TimerReset },
  { id: 'history', title: '変更履歴', icon: HistoryIcon },
  { id: 'members', title: '招待管理', icon: Users },
] as const;
type Tab = (typeof tabs)[number]['id'];

function App() {
  const [config, setConfig] = useState<Config>();
  const [email, setEmail] = useState('');
  const [trip, setTrip] = useState<Trip>();
  const [items, setItems] = useState<TripItem[]>([]);
  const [offline, setOffline] = useState(false);
  const [cachedAt, setCachedAt] = useState<string>();
  const [tab, setTab] = useState<Tab>('guide');
  const [day, setDay] = useState('');
  const [anchor, setAnchor] = useState('');
  const [now, setNow] = useState(() => new Date().toISOString());
  const [proposal, setProposal] = useState<Proposal>();
  const [proposalMessage, setProposalMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyCount = useRef(0);
  const generation = useRef(0);

  const renderGeneration = generation.current;
  const actionIsCurrent = () => generation.current === renderGeneration && storedIdentity()?.email === email;

  function change(next: Trip, user = email, sequence = renderGeneration) {
    if (generation.current !== sequence || !user || storedIdentity()?.email !== user) return;
    setTrip(next);
    const today = localDay(now, next.zone);
    setDay((previous) => previous || today);
    setAnchor((previous) => {
      if (next.document.activities.some(({ id }) => id === previous)) return previous;
      const snapshot = guide(next.document, now, today, next.zone, true);
      return (snapshot.current ?? snapshot.recent ?? snapshot.next ?? ordered(next.document.activities)[0])?.id ?? '';
    });
    if (user && !storeTrip(user, next)) setNotice('この端末に旅程を保存できませんでした。');
  }

  function reset() {
    setTrip(undefined); setItems([]); setProposal(undefined); setTab('guide'); setDay(''); setAnchor(''); setNotice('');
  }

  async function load() {
    const sequence = ++generation.current;
    const previous = storedIdentity();
    let user = previous?.email;
    setLoading(true); setProblem(''); setDenied(false); setOffline(false);
    reset();
    const stillCurrent = () => generation.current === sequence
      && (!previous || storedIdentity()?.email === previous.email);
    try {
      if (!navigator.onLine) throw new TypeError('Offline');
      const nextConfig = await configure();
      if (generation.current !== sequence) return;
      setConfig(nextConfig);
      if (!previous) { setEmail(''); return; }
      const identity = await api<{ email: string }>('auth/me');
      if (!stillCurrent()) return;
      user = identity.email;
      remember({ email: user, mode: previous.mode });
      setEmail(user);
      const result = await api<{ trips: TripItem[] }>('trips');
      if (generation.current !== sequence || storedIdentity()?.email !== user) return;
      eraseTrips(user, undefined, result.trips.map(({ id }) => id));
      setItems(result.trips);
      if (requestedId) {
        const next = await api<Trip>(`trips/${requestedId}`);
        if (generation.current !== sequence || storedIdentity()?.email !== user) return;
        change(next, user, sequence);
      }
    } catch (error) {
      if (generation.current !== sequence) return;
      if (error instanceof ApiFailure && error.status === 401) {
        await logout(false); setEmail(''); setProblem('ログインの有効期限が切れました。');
      } else if (requestedId && error instanceof ApiFailure && [403, 404].includes(error.status) && user) {
        eraseTrips(user, requestedId); setDenied(true); setProblem(error.message);
      } else if (!navigator.onLine || error instanceof TypeError) {
        setOffline(true);
        const identity = storedIdentity();
        setEmail(identity?.email ?? '');
        if (identity) {
          setItems(offlineTrips(identity.email));
          const saved = requestedId && readTrip(identity.email, requestedId);
          if (saved) { setCachedAt(saved.savedAt); setTrip(saved.trip); setDay(localDay(now, saved.trip.zone)); }
        }
      } else {
        setProblem(messageOf(error));
      }
    } finally {
      if (generation.current === sequence) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // Keep the time display live without refetching the shared plan every minute.
    const timer = window.setInterval(() => setNow(new Date().toISOString()), 15_000);
    const reload = () => { void load(); };
    const sync = (event: StorageEvent) => {
      const removedTrip = requestedId && event.newValue === null && event.key?.startsWith('tabi:trip:') && event.key.endsWith(`:${requestedId}`);
      if (event.key === identityKey || event.key === null || removedTrip) reload();
    };
    window.addEventListener('online', reload);
    window.addEventListener('offline', reload);
    window.addEventListener('storage', sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', reload);
      window.removeEventListener('offline', reload);
      window.removeEventListener('storage', sync);
    };
  }, []);

  async function run(work: () => Promise<void>) {
    const sequence = generation.current;
    busyCount.current += 1;
    setBusy(true); setProblem(''); setNotice('');
    try { await work(); return true; }
    catch (error) {
      if (generation.current !== sequence) return false;
      if (error instanceof ApiFailure && error.status === 401) {
        await logout(false); reset(); setEmail(''); setProblem('ログインの有効期限が切れました。');
      } else if (error instanceof ApiFailure && requestedId && [403, 404].includes(error.status)) {
        // A missing subresource (such as an expired proposal) can also produce 404.
        try {
          const latest = await api<Trip>(`trips/${requestedId}`);
          if (trip && latest.role !== trip.role) { reset(); change(latest); }
          setProblem(error.message);
        } catch (check) {
          if (check instanceof ApiFailure && [403, 404].includes(check.status)) {
            const identity = storedIdentity();
            if (identity) eraseTrips(identity.email, requestedId);
            reset(); setDenied(true);
          }
          setProblem(messageOf(check));
        }
      } else {
        setProblem(messageOf(error));
      }
      return false;
    } finally {
      busyCount.current -= 1;
      if (!busyCount.current) setBusy(false);
    }
  }

  const shownTab = offline ? 'guide' : tab;
  const editable = !!trip && canEdit(trip.role) && !offline;
  return <>
    <header className="topbar"><div className="topbar-inner">
      <a className="brand" href="/"><span><Compass size={22} aria-hidden="true" /></span>旅のしおり</a>
      <div className="topbar-actions">
        {email && <button className="quiet logout" onClick={() => void (async () => {
          ++generation.current; await logout(); reset(); setLoading(false); setEmail(''); setDenied(false); setProblem(''); setOffline(!navigator.onLine);
        })()}><LogOut size={17} aria-hidden="true" /><span>ログアウト</span></button>}
      </div>
    </div></header>
    <main className="layout">
      {requestedId && <a className="back-link" href="/"><ArrowLeft size={17} aria-hidden="true" />旅行一覧</a>}
      {offline && <div className="notice offline" role="status"><WifiOff size={19} aria-hidden="true" /><div>
        <strong>オフライン</strong>
        <p>{trip && cachedAt ? `最後の取得 ${dateTimeText(cachedAt, trip.zone)}（${trip.zone}）。保存済みの旅程を表示しています。` : 'この端末に取得済みの旅程は、旅行一覧から開けます。'}</p>
      </div></div>}
      {problem && <div className="notice error" role="alert">{problem}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      {loading ? <p className="panel" role="status">読み込み中…</p>
        : !email ? <Login config={config} busy={busy} run={run} ready={load} />
          : !requestedId ? <TripList items={items} offline={offline} busy={busy} run={run} />
            : !trip ? <section className="panel empty">
              <h1>{denied ? 'この旅行を表示できません' : offline ? 'この旅程は端末に未保存です' : '旅程を読み込めませんでした'}</h1>
              <button className="secondary" onClick={() => void load()}><RefreshCw size={16} />再読み込み</button>
            </section>
              : <>
                <div className="trip-title">
                  <div><p className="trip-context">{roleLabel[trip.role]} <span>·</span> {trip.zone}</p><h1>{trip.title}</h1></div>
                  {!offline && <div className="actions trip-tools">
                    <button className="secondary" disabled={busy} onClick={() => void run(async () => {
                      await navigator.clipboard.writeText(location.origin + `/trip/${trip.id}`); setNotice('旅行のURLをコピーしました。');
                    })}><Clipboard size={16} />URLをコピー</button>
                    <button className="icon-button" disabled={busy} aria-label="最新版を読み込む" title="最新版を読み込む" onClick={() => void load()}><RefreshCw size={17} /></button>
                  </div>}
                </div>
                {!offline && <nav className="tabs" aria-label="旅行メニュー">{tabs.filter(({ id }) => id === 'guide' || id === 'history'
                  || ((id === 'edit' || id === 'adjust') && editable) || (id === 'members' && trip.role === 'organizer'))
                  .map(({ id, title, icon: Icon }) => <button key={id} aria-current={shownTab === id ? 'page' : undefined}
                    onClick={() => { setTab(id); setProblem(''); setNotice(''); }}><Icon size={17} aria-hidden="true" />{title}</button>)}</nav>}
                {shownTab === 'guide' && <Guide trip={trip} day={day} setDay={setDay} now={now} />}
                {shownTab === 'edit' && editable && <Editor key={trip.version} trip={trip} busy={busy} run={run} change={(next) => {
                  if (actionIsCurrent()) { change(next); setProposal(undefined); setNotice('旅程を保存しました。'); }
                }} />}
                {shownTab === 'adjust' && editable && <Adjustments trip={trip} anchor={anchor} setAnchor={(next) => {
                  setAnchor(next); setProposal(undefined); setProposalMessage('');
                }} proposal={proposal}
                  proposalMessage={proposalMessage} busy={busy} compute={(input: ProposalInput) => void run(async () => {
                    const result = await api<Proposal>(`trips/${trip.id}/proposals`, 'POST', { version: trip.version, input });
                    if (actionIsCurrent()) { setProposalMessage(''); setProposal(result); }
                  })} apply={(index) => void run(async () => {
                    try {
                      const updated = await api<Trip>(`trips/${trip.id}/proposals/${proposal!.id}`, 'POST', { index });
                      if (actionIsCurrent()) { change(updated); setProposal(undefined); setNotice('修正案を共有旅程に反映しました。'); }
                    } catch (error) {
                      if (!(error instanceof ApiFailure) || !error.payload.proposal) throw error;
                      if (actionIsCurrent()) {
                        change(error.payload.trip as Trip);
                        setProposal(error.payload.proposal as Proposal); setProposalMessage(error.message);
                      }
                    }
                  })} record={(activityId: string, draft: () => Actual) => void run(async () => {
                    const result = await api<{ trip: Trip; proposal: Proposal }>(`trips/${trip.id}/actuals`, 'POST', {
                      version: trip.version, activityId, ...draft(),
                    });
                    if (actionIsCurrent()) {
                      change(result.trip); setProposalMessage(''); setProposal(result.proposal); setNotice('実績を記録しました。');
                    }
                  })} />}
                {shownTab === 'history' && <HistoryView trip={trip} busy={busy} run={run} change={(next) => {
                  if (actionIsCurrent()) { change(next); setProposal(undefined); setNotice('変更を取り消しました。'); }
                }} />}
                {shownTab === 'members' && trip.role === 'organizer' && <Members trip={trip} busy={busy} run={run} />}
              </>}
      <footer><details><summary><CircleHelp size={16} aria-hidden="true" />オフライン保存について</summary>
        <p>閲覧した旅行の予定・寄り道候補・実績・取得日時を、このブラウザに保存します。招待一覧と変更履歴はオフラインでは表示しません。ログアウトや、オンラインで権限の失効を確認したときに保存データを削除します。通信できない端末から保存済みの旅程を即時に消すことはできません。</p>
      </details></footer>
    </main>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
