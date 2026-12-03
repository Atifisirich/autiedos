/**
 * Pacing engine (lesson planning specialty, docs/lesson-planning-specialty.md). Pure functions, no I/O.
 *
 *  1. teachingSlots: the REAL teaching calendar of one section-subject: periods per weekday from the timetable, minus
 *     holidays, exam days, revision buffer days before each exam, periods eaten by events and short days.
 *  2. buildPacingGuide: spreads a curriculum map's chapters (with weights; optional chapters marked) over those slots,
 *     with dates and the exam each chapter has to be finished before.
 *  3. forecastCoverage: compares what was planned to date with what was taught, works out the current pace and projects
 *     every remaining chapter's finish date ("Maths 9A is 9 teaching days behind; at the current pace chapter 6 finishes
 *     after the half-yearly exams").
 *  4. catchUpOptions: merge / compress / drop optional / extra periods / move practice to homework, each with what it
 *     saves, whether it closes the gap and its trade-offs.
 *  5. curriculumDiff: what changed between two versions of a curriculum map (year rollover copy-forward).
 */
import { addDays, eachDate, isoWeekday, type ISODate } from '../time';

// ---------------------------------------------------------------- calendar -> teaching slots
export interface PacingExam {
  start: ISODate;
  end: ISODate;
  name: string;
}

export interface TeachingCalendarInput {
  from: ISODate;
  to: ISODate;
  /** ISO weekdays the school works (1 = Monday). */
  workingDays: number[];
  holidays: ISODate[];
  /** Extra working days (e.g. a working Saturday) */
  extraWorkingDays?: ISODate[];
  exams: PacingExam[];
  /** Events that take periods away (sports day, assembly overrun); periodsLost >= the day's periods = whole day. */
  events?: { date: ISODate; periodsLost: number; name?: string }[];
  /** Short days: a fraction of the normal periods (0.5 = half day). */
  shortDays?: { date: ISODate; factor: number }[];
  /** The subject's periods for this section on each ISO weekday (from the timetable). */
  periodsByWeekday: Record<number, number>;
  /** Working days before each exam kept for revision (no new content). */
  examBufferDays?: number;
}

export type LostReason = 'holiday' | 'exam' | 'revision' | 'event' | 'short_day';

export interface TeachingSlot {
  date: ISODate;
  periods: number;
}

export interface TeachingCalendar {
  slots: TeachingSlot[];
  lost: { date: ISODate; periods: number; reason: LostReason; name?: string }[];
  totalPeriods: number;
}

export function teachingSlots(i: TeachingCalendarInput): TeachingCalendar {
  const holidays = new Set(i.holidays);
  const extra = new Set(i.extraWorkingDays ?? []);
  const working = (d: ISODate) => !holidays.has(d) && (i.workingDays.includes(isoWeekday(d)) || extra.has(d));
  const examOf = new Map<ISODate, string>();
  for (const e of i.exams) for (const d of eachDate(e.start, e.end)) examOf.set(d, e.name);
  // revision buffer: the N working days just before each exam
  const revision = new Map<ISODate, string>();
  const buffer = Math.max(0, i.examBufferDays ?? 0);
  for (const e of i.exams) {
    let d = addDays(e.start, -1);
    let n = 0;
    for (let k = 0; k < 60 && n < buffer; k++, d = addDays(d, -1)) {
      if (!working(d) || examOf.has(d)) continue;
      revision.set(d, e.name);
      n++;
    }
  }
  const events = new Map<ISODate, { periodsLost: number; name?: string }>();
  for (const ev of i.events ?? []) {
    const prev = events.get(ev.date);
    events.set(ev.date, { periodsLost: (prev?.periodsLost ?? 0) + Math.max(0, ev.periodsLost), name: ev.name ?? prev?.name });
  }
  const short = new Map((i.shortDays ?? []).map((s) => [s.date, Math.min(1, Math.max(0, s.factor))]));
  const slots: TeachingSlot[] = [];
  const lost: TeachingCalendar['lost'] = [];
  if (i.from > i.to) return { slots, lost, totalPeriods: 0 };
  for (const d of eachDate(i.from, i.to)) {
    const normal = Math.max(0, i.periodsByWeekday[isoWeekday(d)] ?? 0);
    if (!normal && !extra.has(d)) continue;
    if (holidays.has(d)) {
      if (normal) lost.push({ date: d, periods: normal, reason: 'holiday' });
      continue;
    }
    if (!working(d)) continue;
    if (examOf.has(d)) {
      if (normal) lost.push({ date: d, periods: normal, reason: 'exam', name: examOf.get(d) });
      continue;
    }
    if (revision.has(d)) {
      if (normal) lost.push({ date: d, periods: normal, reason: 'revision', name: revision.get(d) });
      continue;
    }
    let n = normal;
    const f = short.get(d);
    if (f !== undefined) {
      const kept = Math.floor(n * f);
      if (n - kept > 0) lost.push({ date: d, periods: n - kept, reason: 'short_day' });
      n = kept;
    }
    const ev = events.get(d);
    if (ev && n > 0) {
      const gone = Math.min(n, ev.periodsLost);
      if (gone > 0) lost.push({ date: d, periods: gone, reason: 'event', name: ev.name });
      n -= gone;
    }
    if (n > 0) slots.push({ date: d, periods: n });
  }
  return { slots, lost, totalPeriods: slots.reduce((s, x) => s + x.periods, 0) };
}

/** One date per period, in order (the form the older coverage functions use). */
export function slotDates(slots: TeachingSlot[]): ISODate[] {
  const out: ISODate[] = [];
  for (const s of slots) for (let k = 0; k < s.periods; k++) out.push(s.date);
  return out;
}

// ---------------------------------------------------------------- pacing guide
export interface PacingChapter {
  id: string;
  name: string;
  /** Periods the map estimates. */
  periods: number;
  /** Relative weight when the calendar is short (default: periods). */
  weight?: number;
  /** Enrichment / optional chapter (can be dropped in a catch-up). */
  optional?: boolean;
}

export interface PacingItem {
  id: string;
  name: string;
  seq: number;
  periods: number;
  plannedPeriods: number;
  start: ISODate | null;
  end: ISODate | null;
  /** First exam starting after the chapter's planned end: the chapter is meant to be done before it. */
  examBefore: string | null;
  examBeforeDate: ISODate | null;
  optional: boolean;
  /** Index of the chapter's first period in the flattened period list. */
  startIndex: number;
}

export interface PacingGuide {
  items: PacingItem[];
  availablePeriods: number;
  neededPeriods: number;
  /** Periods left over at the end (positive) or missing (negative, before compression). */
  spare: number;
  compressed: { id: string; from: number; to: number }[];
}

/**
 * Places chapters in order. When they need more periods than the calendar has, periods are shared out by weight
 * (largest remainder, minimum 1 per chapter) and `compressed` lists what was cut; spare periods stay at the end
 * as a buffer.
 */
export function buildPacingGuide(chapters: PacingChapter[], slots: TeachingSlot[], exams: PacingExam[] = []): PacingGuide {
  const dates = slotDates(slots);
  const avail = dates.length;
  const need = chapters.reduce((s, c) => s + Math.max(0, c.periods), 0);
  let loads = chapters.map((c) => Math.max(1, c.periods));
  const compressed: PacingGuide['compressed'] = [];
  if (need > avail && avail > 0 && chapters.length) {
    loads = shareByWeight(chapters.map((c) => c.weight ?? c.periods), Math.max(avail, chapters.length));
    chapters.forEach((c, i) => loads[i]! < c.periods && compressed.push({ id: c.id, from: c.periods, to: loads[i]! }));
  }
  const sortedExams = [...exams].sort((a, b) => a.start.localeCompare(b.start));
  const items: PacingItem[] = [];
  let cursor = 0;
  chapters.forEach((c, i) => {
    const n = loads[i]!;
    const startIdx = cursor;
    const endIdx = Math.min(avail - 1, cursor + n - 1);
    const placed = startIdx < avail;
    const end = placed ? dates[endIdx]! : null;
    const exam = end ? sortedExams.find((e) => e.start > end) ?? null : null;
    items.push({ id: c.id, name: c.name, seq: i + 1, periods: c.periods, plannedPeriods: placed ? endIdx - startIdx + 1 : 0, start: placed ? dates[startIdx]! : null, end, examBefore: exam?.name ?? null, examBeforeDate: exam?.start ?? null, optional: !!c.optional, startIndex: startIdx });
    cursor += n;
  });
  return { items, availablePeriods: avail, neededPeriods: need, spare: avail - need, compressed };
}

/** Largest-remainder split of `total` by weights, at least 1 each (when total allows). */
export function shareByWeight(weights: number[], total: number): number[] {
  const w = weights.map((x) => Math.max(0.0001, x));
  const sum = w.reduce((s, x) => s + x, 0);
  const minEach = total >= w.length ? 1 : 0;
  const rest = total - minEach * w.length;
  const raw = w.map((x) => (x / sum) * rest);
  const out = raw.map((x) => minEach + Math.floor(x));
  let left = total - out.reduce((s, x) => s + x, 0);
  const order = raw.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && order.length; k++, left--) out[order[k % order.length]!.i]! += 1;
  return out;
}

// ---------------------------------------------------------------- coverage forecast
export type PacingStatus = 'on_track' | 'at_risk' | 'critical';

export interface ForecastInput {
  guide: PacingGuide;
  /** The full calendar the guide was built on (all slots from the start of the year). */
  slots: TeachingSlot[];
  today: ISODate;
  /** Periods actually taught so far (class logs / delivered plans). */
  taughtPeriods: number;
  /** Recent window: planned vs taught periods over the last few weeks; drives the pace. */
  recent?: { planned: number; taught: number } | null;
  exams?: PacingExam[];
  policy?: { atRiskDays?: number; criticalDays?: number };
}

export interface ChapterForecast {
  id: string;
  name: string;
  plannedEnd: ISODate | null;
  projectedEnd: ISODate | null;
  examBefore: string | null;
  examBeforeDate: ISODate | null;
  /** Projected to finish on or after the exam it should precede. */
  missesExam: boolean;
  done: boolean;
}

export interface CoverageForecast {
  status: PacingStatus;
  plannedToDate: number;
  taught: number;
  periodsBehind: number;
  /** Teaching days the class is behind (positive) or ahead (negative). */
  teachingDaysBehind: number;
  /** Periods of content delivered per timetabled period recently (1 = on pace). */
  pace: number;
  totalPlanned: number;
  remainingPeriods: number;
  projectedFinish: ISODate | null;
  /** First chapter projected to miss its exam. */
  firstSlip: { id: string; name: string; exam: string; examDate: ISODate; projectedEnd: ISODate | null } | null;
  chapters: ChapterForecast[];
  pctCovered: number;
}

export function forecastCoverage(i: ForecastInput): CoverageForecast {
  const dates = slotDates(i.slots);
  const totalPlanned = i.guide.items.reduce((s, x) => s + x.plannedPeriods, 0);
  const pastIdx = dates.filter((d) => d <= i.today).length;
  const plannedToDate = Math.min(totalPlanned, pastIdx);
  const taught = Math.max(0, Math.min(i.taughtPeriods, totalPlanned));
  const periodsBehind = plannedToDate - taught;
  // teaching days behind: the distinct teaching dates spanned by the missing periods, counted back from today
  let teachingDaysBehind = 0;
  if (periodsBehind > 0) {
    const missing = dates.slice(Math.max(0, pastIdx - periodsBehind), pastIdx);
    teachingDaysBehind = new Set(missing).size;
  } else if (periodsBehind < 0) {
    const ahead = dates.slice(pastIdx, pastIdx - periodsBehind);
    teachingDaysBehind = -new Set(ahead).size;
  }
  const rawPace = i.recent && i.recent.planned > 0 ? i.recent.taught / i.recent.planned : plannedToDate > 0 ? taught / plannedToDate : 1;
  const pace = Math.round(Math.min(1.5, Math.max(0.3, rawPace)) * 100) / 100;
  const future = dates.slice(pastIdx);
  const remainingPeriods = Math.max(0, totalPlanned - taught);
  // the k-th remaining period of content is delivered on future[ceil(k / pace) - 1]
  const dateFor = (k: number): ISODate | null => (k <= 0 ? i.today : future[Math.ceil(k / pace) - 1] ?? null);
  const chapters: ChapterForecast[] = [];
  let cum = 0;
  let firstSlip: CoverageForecast['firstSlip'] = null;
  for (const it of i.guide.items) {
    cum += it.plannedPeriods;
    const done = cum <= taught;
    const projectedEnd = done ? it.end : dateFor(cum - taught);
    const missesExam = !done && !!it.examBeforeDate && (projectedEnd === null || projectedEnd >= it.examBeforeDate);
    chapters.push({ id: it.id, name: it.name, plannedEnd: it.end, projectedEnd, examBefore: it.examBefore, examBeforeDate: it.examBeforeDate, missesExam, done });
    if (missesExam && !firstSlip) firstSlip = { id: it.id, name: it.name, exam: it.examBefore!, examDate: it.examBeforeDate!, projectedEnd };
  }
  const atRisk = i.policy?.atRiskDays ?? 3;
  const critical = i.policy?.criticalDays ?? 8;
  const status: PacingStatus = teachingDaysBehind > critical || (firstSlip && teachingDaysBehind > atRisk) ? 'critical' : teachingDaysBehind > atRisk || firstSlip ? 'at_risk' : 'on_track';
  return {
    status,
    plannedToDate,
    taught,
    periodsBehind,
    teachingDaysBehind,
    pace,
    totalPlanned,
    remainingPeriods,
    projectedFinish: remainingPeriods ? dateFor(remainingPeriods) : i.today,
    firstSlip,
    chapters,
    pctCovered: totalPlanned ? Math.round((taught / totalPlanned) * 1000) / 10 : 0,
  };
}

// ---------------------------------------------------------------- catch-up plan
export type CatchUpKind = 'compress' | 'merge' | 'drop_optional' | 'homework_shift' | 'extra_periods';

export interface CatchUpChapter {
  id: string;
  name: string;
  periods: number;
  optional?: boolean;
  weight?: number;
}

export interface CatchUpOption {
  kind: CatchUpKind;
  periodsSaved: number;
  closesGap: boolean;
  risk: 'low' | 'medium' | 'high';
  /** New periods per remaining chapter (0 = dropped). */
  plan: { id: string; name: string; from: number; to: number; note: 'merged' | 'compressed' | 'dropped' | 'homework' | 'unchanged' | 'extra'; mergedWith?: string }[];
  /** i18n keys (lesson2.tradeoff.*) with vars: what the school gives up. */
  tradeOffs: { key: string; vars?: Record<string, string | number> }[];
  /** extra_periods only */
  extraPerWeek?: number;
}

export interface CatchUpResult {
  gap: number;
  available: number;
  needed: number;
  options: CatchUpOption[];
  recommended: CatchUpKind | null;
}

/**
 * Options to close a gap of `needed - available` periods before a deadline (the next exam or year end).
 * Pure arithmetic; the AI only writes the narrative around the option the teacher picks.
 */
export function catchUpOptions(input: { remaining: CatchUpChapter[]; availablePeriods: number; weeksLeft: number; practiceShare?: number; minPerChapter?: number }): CatchUpResult {
  const rem = input.remaining.filter((c) => c.periods > 0);
  const needed = rem.reduce((s, c) => s + c.periods, 0);
  const available = Math.max(0, input.availablePeriods);
  const gap = Math.max(0, needed - available);
  const minEach = input.minPerChapter ?? 1;
  const unchanged = () => rem.map((c) => ({ id: c.id, name: c.name, from: c.periods, to: c.periods, note: 'unchanged' as const }));
  const options: CatchUpOption[] = [];

  // 1. merge adjacent short chapters: shared introduction and consolidation saves one period per merge
  {
    const plan = unchanged() as CatchUpOption['plan'];
    const sorted = [...rem.map((c) => c.periods)].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    let saved = 0;
    for (let k = 0; k + 1 < plan.length && saved < Math.max(gap, 1); k++) {
      const a = plan[k]!;
      const b = plan[k + 1]!;
      if (a.note !== 'unchanged' || b.note !== 'unchanged' || a.from > median || b.from > median || a.from + b.from < 4) continue;
      b.to = b.from - 1;
      b.note = 'merged';
      b.mergedWith = a.id;
      a.note = 'merged';
      saved++;
      k++;
    }
    if (saved) options.push({ kind: 'merge', periodsSaved: saved, closesGap: saved >= gap, risk: 'low', plan, tradeOffs: [{ key: 'lesson2.tradeoff.merge', vars: { n: saved } }] });
  }
  // 2. drop optional / enrichment chapters (taught as self-study)
  {
    const opt = rem.filter((c) => c.optional);
    const saved = opt.reduce((s, c) => s + c.periods, 0);
    if (saved) options.push({ kind: 'drop_optional', periodsSaved: saved, closesGap: saved >= gap, risk: 'medium', plan: rem.map((c) => ({ id: c.id, name: c.name, from: c.periods, to: c.optional ? 0 : c.periods, note: c.optional ? ('dropped' as const) : ('unchanged' as const) })), tradeOffs: [{ key: 'lesson2.tradeoff.dropOptional', vars: { chapters: opt.map((c) => c.name).join(', ') } }] });
  }
  // 3. move practice to homework: a share of each chapter's practice periods
  {
    const share = input.practiceShare ?? 0.2;
    const plan = rem.map((c) => {
      const cut = c.periods >= 4 ? Math.max(0, Math.floor(c.periods * share)) : 0;
      return { id: c.id, name: c.name, from: c.periods, to: c.periods - cut, note: cut ? ('homework' as const) : ('unchanged' as const) };
    });
    const saved = plan.reduce((s, p) => s + p.from - p.to, 0);
    if (saved) options.push({ kind: 'homework_shift', periodsSaved: saved, closesGap: saved >= gap, risk: 'medium', plan, tradeOffs: [{ key: 'lesson2.tradeoff.homework', vars: { n: saved, minutes: saved * 20 } }] });
  }
  // 4. compress proportionally to fit
  if (gap > 0 && rem.length) {
    const target = Math.max(available, rem.length * minEach);
    const loads = shareByWeight(rem.map((c) => c.weight ?? c.periods), target);
    const plan = rem.map((c, k) => ({ id: c.id, name: c.name, from: c.periods, to: Math.min(c.periods, loads[k]!), note: loads[k]! < c.periods ? ('compressed' as const) : ('unchanged' as const) }));
    const saved = plan.reduce((s, p) => s + p.from - p.to, 0);
    const pct = needed ? Math.round((saved / needed) * 100) : 0;
    options.push({ kind: 'compress', periodsSaved: saved, closesGap: saved >= gap, risk: pct > 25 ? 'high' : pct > 10 ? 'medium' : 'low', plan, tradeOffs: [{ key: 'lesson2.tradeoff.compress', vars: { pct } }] });
  }
  // 5. extra periods per week until the deadline
  if (gap > 0) {
    const weeks = Math.max(1, input.weeksLeft);
    const extra = Math.ceil(gap / weeks);
    options.push({ kind: 'extra_periods', periodsSaved: gap, closesGap: true, risk: extra > 2 ? 'high' : 'medium', plan: unchanged(), extraPerWeek: extra, tradeOffs: [{ key: 'lesson2.tradeoff.extra', vars: { n: extra, weeks } }] });
  }
  const riskRank = { low: 0, medium: 1, high: 2 } as const;
  const closing = options.filter((o) => o.closesGap).sort((a, b) => riskRank[a.risk] - riskRank[b.risk] || a.periodsSaved - b.periodsSaved);
  return { gap, available, needed, options, recommended: gap === 0 ? null : closing[0]?.kind ?? [...options].sort((a, b) => b.periodsSaved - a.periodsSaved)[0]?.kind ?? null };
}

// ---------------------------------------------------------------- curriculum diff (year rollover)
export interface DiffChapter {
  name: string;
  periods: number;
  topics: { name: string; outcomes: string[] }[];
}

export interface CurriculumDiff {
  added: string[];
  removed: string[];
  periodsChanged: { name: string; from: number; to: number }[];
  topicsAdded: { chapter: string; topic: string }[];
  topicsRemoved: { chapter: string; topic: string }[];
  outcomesChanged: { chapter: string; topic: string; added: string[]; removed: string[] }[];
  unchanged: number;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export function curriculumDiff(from: DiffChapter[], to: DiffChapter[]): CurriculumDiff {
  const out: CurriculumDiff = { added: [], removed: [], periodsChanged: [], topicsAdded: [], topicsRemoved: [], outcomesChanged: [], unchanged: 0 };
  const old = new Map(from.map((c) => [norm(c.name), c]));
  const neu = new Map(to.map((c) => [norm(c.name), c]));
  for (const [k, c] of neu) if (!old.has(k)) out.added.push(c.name);
  for (const [k, c] of old) if (!neu.has(k)) out.removed.push(c.name);
  for (const [k, n] of neu) {
    const o = old.get(k);
    if (!o) continue;
    let same = true;
    if (o.periods !== n.periods) {
      out.periodsChanged.push({ name: n.name, from: o.periods, to: n.periods });
      same = false;
    }
    const ot = new Map(o.topics.map((t) => [norm(t.name), t]));
    const nt = new Map(n.topics.map((t) => [norm(t.name), t]));
    for (const [tk, t] of nt) if (!ot.has(tk)) (out.topicsAdded.push({ chapter: n.name, topic: t.name }), (same = false));
    for (const [tk, t] of ot) if (!nt.has(tk)) (out.topicsRemoved.push({ chapter: n.name, topic: t.name }), (same = false));
    for (const [tk, t] of nt) {
      const prev = ot.get(tk);
      if (!prev) continue;
      const a = t.outcomes.filter((x) => !prev.outcomes.map(norm).includes(norm(x)));
      const r = prev.outcomes.filter((x) => !t.outcomes.map(norm).includes(norm(x)));
      if (a.length || r.length) {
        out.outcomesChanged.push({ chapter: n.name, topic: t.name, added: a, removed: r });
        same = false;
      }
    }
    if (same) out.unchanged++;
  }
  return out;
}
