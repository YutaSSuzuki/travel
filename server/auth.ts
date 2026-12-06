export interface Env {
  DB: D1Database;
  LOCAL_DEMO?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  INVITE_RESEND_KEY?: string;
  INVITE_FROM?: string;
  SITE_ORIGIN?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
}

export const demoUsers = [
  { email: 'organizer@example.test', label: '幹事' },
  { email: 'editor@example.test', label: '編集者' },
  { email: 'viewer@example.test', label: '閲覧者' },
  { email: 'guest@example.test', label: '未招待者' },
];

export function demoEnabled(request: Request, env: Env) {
  return env.LOCAL_DEMO === 'true' && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname);
}

export function authConfig(request: Request, env: Env) {
  if (demoEnabled(request, env)) return { mode: 'demo', users: demoUsers } as const;
  if (env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY) {
    return { mode: 'supabase', url: env.SUPABASE_URL, key: env.SUPABASE_PUBLISHABLE_KEY } as const;
  }
  return { mode: 'unconfigured' } as const;
}

async function hash(token: string) {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function startDemo(request: Request, env: Env, email: unknown) {
  if (!demoEnabled(request, env) || !demoUsers.some((user) => user.email === email)) return null;
  const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM local_sessions WHERE expires < ?').bind(Date.now()),
    env.DB.prepare('INSERT INTO local_sessions VALUES (?, ?, ?)').bind(await hash(token), email, Date.now() + 7 * 86_400_000),
  ]);
  return { token, email };
}

export async function stopDemo(request: Request, env: Env) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (token && demoEnabled(request, env)) await env.DB.prepare('DELETE FROM local_sessions WHERE hash = ?').bind(await hash(token)).run();
}

export async function authenticate(request: Request, env: Env) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token || token.length > 8192) return null;
  if (demoEnabled(request, env)) {
    return env.DB.prepare('SELECT email FROM local_sessions WHERE hash = ? AND expires > ?')
      .bind(await hash(token), Date.now()).first<string>('email');
  }
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return null;
  const answer = await fetch(new URL('/auth/v1/user', env.SUPABASE_URL), {
    headers: { Authorization: `Bearer ${token}`, apikey: env.SUPABASE_PUBLISHABLE_KEY },
    cache: 'no-store',
  });
  if (answer.status === 401 || answer.status === 403) return null;
  if (!answer.ok) throw new Error('Auth unavailable');
  const user = await answer.json<{ email?: string; email_confirmed_at?: string; is_anonymous?: boolean }>();
  return user.email_confirmed_at && !user.is_anonymous && typeof user.email === 'string' ? user.email.trim().toLowerCase() : null;
}
