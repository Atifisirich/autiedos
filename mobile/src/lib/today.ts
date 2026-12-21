/**
 * Today's screen joins two server answers: GET /my-day (timetable periods, substitutions, duties, meetings, tasks) and
 * GET /planning/reflect/today (per period: the lesson plan of the day and whether the 20-second reflection is done).
 * Only joining and ordering happens here; every rule (which periods, which plan, holidays, leave) stays on the server.
 */
export interface DayItem {
  kind: string;
  start: string | null;
  end: string | null;
  title: string;
  ref?: string;
  status?: string;
  meta?: { period_seq?: number; room?: string | null; section_id?: string; subject_id?: string | null; logged?: boolean; cover_plan_id?: string | null };
}
export interface Day {
  date: string;
  holiday: string | null;
  on_leave: boolean;
  items: DayItem[];
  attendance: { check_in_at: string | null; check_out_at: string | null } | null;
  pending_approvals: number;
  unread: number;
}
export interface ReflectPeriod {
  period_seq: number;
  section_id: string;
  subject_id: string;
  section: string;
  subject: string | null;
  substitution_id: string | null;
  date: string;
  plan_id: string | null;
  plan_status: string | null;
  topic: string | null;
  exit_questions: string[];
  reflected: boolean;
}
export interface ReflectToday {
  date: string;
  periods: ReflectPeriod[];
  prompts: string[];
}

export interface TodayRow {
  key: string;
  item: DayItem;
  /** Section to mark attendance for (own periods and substitutions with a known section). */
  sectionId: string | null;
  /** Lesson plan to open: the cover plan of a substitution, else the day's plan for the period. */
  planId: string | null;
  topic: string | null;
  reflect: ReflectPeriod | null;
}

function matchPeriod(item: DayItem, periods: ReflectPeriod[]): ReflectPeriod | null {
  const seq = item.meta?.period_seq;
  if (seq == null) return null;
  if (item.kind === 'substitution') return periods.find((p) => p.period_seq === seq && p.substitution_id === item.ref) ?? null;
  if (item.kind === 'period') return periods.find((p) => p.period_seq === seq && !p.substitution_id && p.section_id === item.meta?.section_id) ?? null;
  return null;
}

export function buildToday(day: Day, reflect: ReflectToday | null): TodayRow[] {
  const periods = reflect?.periods ?? [];
  return day.items.map((item, n) => {
    const r = matchPeriod(item, periods);
    return {
      key: `${item.kind}:${item.ref ?? item.meta?.period_seq ?? n}:${n}`,
      item,
      sectionId: item.meta?.section_id ?? r?.section_id ?? null,
      planId: item.meta?.cover_plan_id ?? r?.plan_id ?? null,
      topic: r?.topic ?? null,
      reflect: r,
    };
  });
}

/** Periods of today that still wait for a reflection. */
export const reflectionsDue = (reflect: ReflectToday | null): number => (reflect?.periods ?? []).filter((p) => !p.reflected).length;

export interface Offer {
  id: string;
  status: string;
  expires_at: string | null;
  date: string;
  period_seq: number;
  section_name: string;
  subject_name: string | null;
  absent_name: string;
}
/** Offers still open for an answer (the server also refuses expired ones; this only hides them). */
export const openOffers = (offers: Offer[] | null, now: Date = new Date()): Offer[] =>
  (offers ?? []).filter((o) => o.status === 'offered' && (!o.expires_at || new Date(o.expires_at) > now));
