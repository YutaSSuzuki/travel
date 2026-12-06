import type { SupabaseClient } from '@supabase/supabase-js';
import type { Trip, TripItem } from '../shared/model.ts';

export type Config = { mode: 'demo'; users: { email: string; label: string }[] }
  | { mode: 'supabase'; url: string; key: string } | { mode: 'unconfigured' };
type Identity = { email: string; mode: 'demo' | 'supabase' };
export const identityKey = 'tabi:identity';
const demoKey = 'tabi:local-token';
const supabaseKey = 'tabi:managed-auth';
const cachePrefix = 'tabi:trip:';
let supabase: SupabaseClient | undefined;

export class ApiFailure extends Error {
  readonly status: number;
  readonly payload: Record<string, unknown>;
  constructor(status: number, payload: Record<string, unknown>) {
    super(typeof payload.error === 'string' ? payload.error : '通信に失敗しました。');
    this.status = status;
    this.payload = payload;
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const result = await fetch(url, { ...options, cache: 'no-store' });
  const data = await result.json() as Record<string, unknown>;
  if (!result.ok) throw new ApiFailure(result.status, data);
  return data as T;
}

export async function configure() {
  const config = await request<Config>('/api/auth/config');
  if (config.mode === 'supabase' && !supabase) {
    const { createClient } = await import('@supabase/supabase-js');
    supabase = createClient(config.url, config.key, { auth: { storageKey: supabaseKey } });
  }
  return config;
}

export function storedIdentity(): Identity | null {
  try { return JSON.parse(localStorage.getItem(identityKey) ?? 'null') as Identity | null; }
  catch { return null; }
}

export function remember(identity: Identity) {
  const previous = storedIdentity();
  if (previous && previous.email !== identity.email) eraseTrips(previous.email);
  localStorage.setItem(identityKey, JSON.stringify(identity));
}

async function token() {
  const identity = storedIdentity();
  if (identity?.mode === 'demo') return localStorage.getItem(demoKey);
  const session = await supabase?.auth.getSession();
  if (session?.error && session.error.status && session.error.status >= 500) throw new Error('認証サービスに接続できません。');
  return session?.data.session?.access_token ?? null;
}

export async function api<T>(path: string, method = 'GET', body?: unknown) {
  const auth = await token();
  if (!auth) throw new ApiFailure(401, { error: 'ログインしてください。' });
  return request<T>(`/api/${path}`, {
    method, headers: { Authorization: `Bearer ${auth}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export async function loginDemo(email: string) {
  const auth = await request<{ token: string; email: string }>('/api/auth/demo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
  });
  localStorage.setItem(demoKey, auth.token);
  remember({ mode: 'demo', email: auth.email });
  return auth.email;
}

export async function sendOtp(email: string) {
  if (!supabase) throw new Error('ログインが設定されていません。');
  const result = await supabase.auth.signInWithOtp({ email });
  if (result.error) throw new Error('コードを送信できませんでした。メールアドレスを確認し、少し待ってから再試行してください。');
}

export async function verifyOtp(email: string, otp: string) {
  if (!supabase) throw new Error('ログインが設定されていません。');
  const result = await supabase.auth.verifyOtp({ email, token: otp, type: 'email' });
  if (result.error || !result.data.user?.email) throw new Error('コードが無効か期限切れです。');
  const verified = result.data.user.email.trim().toLowerCase();
  remember({ mode: 'supabase', email: verified });
  return verified;
}

export async function logout(contactServer = true) {
  const email = storedIdentity()?.email;
  const mode = storedIdentity()?.mode;
  const localToken = localStorage.getItem(demoKey);
  if (email) eraseTrips(email);
  localStorage.removeItem(identityKey);
  localStorage.removeItem(demoKey);
  // Remove the managed session locally even when the provider is unreachable.
  const pending = mode === 'supabase' && navigator.onLine && contactServer
    ? supabase?.auth.signOut({ scope: 'local' }).catch(() => undefined)
    : undefined;
  localStorage.removeItem(supabaseKey);
  localStorage.removeItem(`${supabaseKey}-code-verifier`);
  void pending;
  if (contactServer && mode === 'demo' && localToken && navigator.onLine) {
    void request('/api/auth/demo', { method: 'DELETE', headers: { Authorization: `Bearer ${localToken}` } }).catch(() => undefined);
  }
}

type Cached = { trip: Trip; savedAt: string };
const cacheKey = (email: string, id: string) => `${cachePrefix}${encodeURIComponent(email)}:${id}`;

export function readTrip(email: string, id: string): Cached | undefined {
  try { return JSON.parse(localStorage.getItem(cacheKey(email, id)) ?? 'null') ?? undefined; }
  catch { return undefined; }
}

export function storeTrip(email: string, trip: Trip) {
  if (storedIdentity()?.email !== email) return;
  try {
    localStorage.setItem(cacheKey(email, trip.id), JSON.stringify({ trip, savedAt: new Date().toISOString() }));
    return true;
  } catch {
    // Quotas and disabled storage affect offline availability only.
    return false;
  }
}

export function eraseTrips(email: string, id?: string, keep?: string[]) {
  if (id) localStorage.removeItem(cacheKey(email, id));
  else {
    const prefix = cacheKey(email, '');
    Object.keys(localStorage).filter((key) => key.startsWith(prefix) && !keep?.includes(key.slice(prefix.length)))
      .forEach((key) => localStorage.removeItem(key));
  }
}

export function offlineTrips(email: string): TripItem[] {
  const prefix = cacheKey(email, '');
  return Object.keys(localStorage).filter((key) => key.startsWith(prefix)).flatMap((key) => {
    const cached = readTrip(email, key.slice(prefix.length));
    if (!cached) return [];
    const { id, title, zone, role } = cached.trip;
    return [{ id, title, zone, role }];
  });
}
