import { addDays, type Circular, type PeriodRow, type Post, type Submission } from '@autoed/shared/erp-portal';

/** ISO weekday (1 = Monday … 7 = Sunday) of a YYYY-MM-DD date. */
export const isoWeekday = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay() || 7;

/** Current time in India as HH:MM (the timetable's bell times are local school times). */
export const istClock = (now: Date = new Date()): string => new Date(now.getTime() + 330 * 60000).toISOString().slice(11, 16);

/** "09:05:00" → "09:05"; anything else as it is. */
export const hhmm = (t: string | null | undefined): string => (t && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : t ?? '');

/** The period running now: the last one that has started (by bell time), or null before the first bell or without bell times. */
export function currentPeriod(rows: readonly PeriodRow[], clock: string): number | null {
  let cur: number | null = null;
  for (const r of [...rows].sort((a, b) => a.seq - b.seq)) if (r.start && hhmm(r.start) <= clock) cur = r.seq;
  return cur;
}

export interface HomeworkItem { post: Post; submitted: boolean; dueSoon: boolean }
/** What the home screen lists: open homework by due date first (not yet submitted), then the newest other posts; at most `max`. */
export function homeworkForHome(posts: readonly Post[], submissions: Readonly<Record<string, Submission>>, today: string, max = 3): { items: HomeworkItem[]; dueSoon: number } {
  const soon = addDays(today, 2);
  const open = posts.filter((p) => p.type === 'homework' && p.due_date && p.due_date >= today && !submissions[p.id])
    .sort((a, b) => (a.due_date! < b.due_date! ? -1 : a.due_date! > b.due_date! ? 1 : 0));
  const rest = posts.filter((p) => !open.includes(p));
  const items = [...open, ...rest].slice(0, max).map((post) => ({ post, submitted: !!submissions[post.id], dueSoon: !!post.due_date && post.due_date >= today && post.due_date <= soon && !submissions[post.id] }));
  return { items, dueSoon: open.filter((p) => p.due_date! <= soon).length };
}

/** Circulars for the home screen: unread or awaiting acknowledgement first, then newest; at most `max`. */
export function circularsForHome(list: readonly Circular[], max = 3): { items: Circular[]; unread: number } {
  const needs = (c: Circular) => !c.read_at || (c.requires_ack && !c.ack_at);
  const items = [...list].sort((a, b) => Number(needs(b)) - Number(needs(a)) || (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)).slice(0, max);
  return { items, unread: list.filter((c) => !c.read_at).length };
}

/** A logo address written straight into the school's branding settings (`logo_url`, `logoUrl` or `logo`), only https. */
export function logoFromBranding(branding: unknown): string | null {
  if (!branding || typeof branding !== 'object') return null;
  const b = branding as Record<string, unknown>;
  for (const k of ['logo_url', 'logoUrl', 'logo']) {
    const v = b[k];
    if (typeof v === 'string' && /^https:\/\/\S+$/i.test(v.trim())) return v.trim();
  }
  return null;
}
