/**
 * Data API access for the ERP (decision 51): every call goes to PostgREST / Supabase as the signed-in user, so row level security is
 * the only barrier. No service key is used anywhere in the ERP pages. The caller's access token lives in the `erp_token` cookie
 * (production: the Supabase Auth access token set by /api/erp/session; local development: a token signed by the dev-only shim,
 * see lib/erp/dev-auth.ts).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const TOKEN_COOKIE = 'erp_token';
export type Sb = SupabaseClient<any, any, any>;

/** PostgREST on its own port has no /rest/v1 prefix (Supabase does): rewrite the path when ERP_DATA_API_URL is set. */
const plainPostgrest = () => !!process.env.ERP_DATA_API_URL;
export const dataApiUrl = () => process.env.ERP_DATA_API_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:3400';
const anonKey = () => process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.ERP_ANON_KEY ?? 'anon';

/** Data API calls that fail are written to the server log (status, path and the error text), so a screen that shows an empty list is traceable. */
async function logged(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, { ...init, cache: 'no-store' });
  if (res.status >= 400 && res.status !== 406) {
    const body = await res.clone().text().catch(() => '');
    console.error(`[erp-data] ${res.status} ${init?.method ?? 'GET'} ${url.replace(/^https?:\/\/[^/]+/, '').slice(0, 160)} ${body.slice(0, 200)}`);
  }
  return res;
}
const urlOf = (input: RequestInfo | URL) => (typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
const noStore: typeof fetch = (input, init) => logged(urlOf(input), init);
const rewrite: typeof fetch = (input, init) => logged(urlOf(input).replace('/rest/v1/', '/'), init);

/** A client that acts as the holder of `token` (or anonymous without one). */
export function userClient(token?: string | null): Sb {
  return createClient(dataApiUrl(), anonKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: token ? { Authorization: `Bearer ${token}` } : {}, fetch: plainPostgrest() ? rewrite : noStore },
    db: { schema: 'erp' },
  }) as Sb;
}

export const core = (sb: Sb) => sb.schema('core');
export const erp = (sb: Sb) => sb.schema('erp');
export const auditDb = (sb: Sb) => sb.schema('audit');

/** Table by "schema.table" or by bare ERP name. */
export function tbl(sb: Sb, name: string) {
  const [s, t] = name.includes('.') ? name.split('.') : ['erp', name];
  return sb.schema(s!).from(t!);
}

/** Throws a readable error when a Data API call failed. */
export function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

export function jwtPayload(token: string): { sub?: string; exp?: number; email?: string } | null {
  try {
    const p = token.split('.')[1];
    if (!p) return null;
    return JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * In-app notifications for other users (parents, teachers). A plain insert, not an upsert: `insert ... on conflict do nothing` also
 * applies the read policy of core.notifications to the new row, and staff may only read their own notifications, so every upsert for
 * someone else failed with a row-level security error (fee reminders, absence alerts, automations: docs/qa-erp.md). A repeat of the same
 * dedupe_key is a unique violation (23505) and is skipped. Returns how many were sent and the first other error.
 */
export async function notifyUsers(sb: Sb, rows: Record<string, unknown>[]): Promise<{ sent: number; error: string | null }> {
  if (!rows.length) return { sent: 0, error: null };
  const first = await core(sb).from('notifications').insert(rows);
  if (!first.error) return { sent: rows.length, error: null };
  if (first.error.code !== '23505') return { sent: 0, error: first.error.message };
  let sent = 0, error: string | null = null;
  for (const r of rows) {
    const { error: e } = await core(sb).from('notifications').insert(r);
    if (!e) sent++; else if (e.code !== '23505') error ??= e.message;
  }
  return { sent, error };
}
