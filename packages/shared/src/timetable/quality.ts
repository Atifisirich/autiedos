/**
 * Timetable quality engine (docs/timetable-specialty.md). Scores a timetable on weighted SOFT preferences; hard rules
 * (no clash, limits, fixed slots) are the generator's and detectClashes' job. Every component is a plain count that can be
 * explained in words ("6 of 240 core lessons are after period 4"), a 0-100 score and a weight 0-10. Pure and fast: a
 * 60-section school (2,600 lessons) scores in a few milliseconds, so the UI can show the quality change of a drag live.
 */
import type { GenEntry, GenInput } from './generator';

export const QUALITY_KEYS = [
  'core_early',
  'heavy_last',
  'lab_double',
  'spread',
  'teacher_gaps',
  'pe_after_lunch',
  'consecutive',
  'continuity',
  'travel',
  'balanced_days',
  'class_teacher_first',
] as const;
export type QualityKey = (typeof QUALITY_KEYS)[number];
export type QualityWeights = Record<QualityKey, number>;

/** Which preferences belong to teachers and which to students (used by the option profiles and the trade-off text). */
export const TEACHER_KEYS: QualityKey[] = ['teacher_gaps', 'consecutive', 'balanced_days', 'travel'];
export const STUDENT_KEYS: QualityKey[] = ['core_early', 'heavy_last', 'lab_double', 'spread', 'pe_after_lunch', 'continuity', 'class_teacher_first'];

export interface QualityRules {
  /** core subjects should be within the first N teaching periods */
  coreBefore: number;
  /** lunch comes after this teaching period (null = no lunch rule) */
  lunchAfter: number | null;
  /** subjects that should not be in the last period (empty = every core subject) */
  heavySubjectIds: string[];
  /** PE / games / activity subjects */
  peSubjectIds: string[];
  /** hard rule: PE never in the period right after lunch (the generator refuses those slots) */
  peNeverAfterLunch: boolean;
  /** room types that are labs / practical rooms (lessons there should be double periods) */
  labRoomTypes: string[];
  /** most periods a teacher should teach in a row */
  maxConsecutive: number;
  /** periods kept free before and after a lesson at another branch (hard), shared teachers */
  travelPeriods: number;
}

export const DEFAULT_RULES: QualityRules = {
  coreBefore: 4,
  lunchAfter: 4,
  heavySubjectIds: [],
  peSubjectIds: [],
  peNeverAfterLunch: false,
  labRoomTypes: ['lab'],
  maxConsecutive: 4,
  travelPeriods: 1,
};

export type QualityPreset = 'cbse' | 'cambridge' | 'custom';

/** Weight presets (0-10). CBSE: core subjects early, PE away from lunch, class teacher first. Cambridge: practicals as doubles, continuity, spread. */
export const QUALITY_PRESETS: Record<Exclude<QualityPreset, 'custom'>, QualityWeights> = {
  cbse: { core_early: 8, heavy_last: 6, lab_double: 4, spread: 7, teacher_gaps: 4, pe_after_lunch: 7, consecutive: 5, continuity: 5, travel: 5, balanced_days: 4, class_teacher_first: 7 },
  cambridge: { core_early: 5, heavy_last: 5, lab_double: 8, spread: 7, teacher_gaps: 5, pe_after_lunch: 5, consecutive: 5, continuity: 7, travel: 5, balanced_days: 5, class_teacher_first: 3 },
};

export function presetWeights(preset: QualityPreset | null | undefined, overrides?: Partial<QualityWeights> | null): QualityWeights {
  const base = QUALITY_PRESETS[preset === 'cambridge' ? 'cambridge' : 'cbse'];
  const w = { ...base };
  for (const k of QUALITY_KEYS) {
    const v = overrides?.[k];
    if (typeof v === 'number' && Number.isFinite(v)) w[k] = Math.max(0, Math.min(10, v));
  }
  return w;
}

export function withRules(r?: Partial<QualityRules> | null): QualityRules {
  return { ...DEFAULT_RULES, ...(r ?? {}), heavySubjectIds: r?.heavySubjectIds ?? [], peSubjectIds: r?.peSubjectIds ?? [], labRoomTypes: r?.labRoomTypes?.length ? r.labRoomTypes : DEFAULT_RULES.labRoomTypes };
}

export interface QualityComponent {
  key: QualityKey;
  weight: number;
  /** 0-100, higher is better */
  score: number;
  /** what is counted as a problem, and out of how many (the plain-language explanation is `ttq.<key>.explain` with {issues, total}) */
  issues: number;
  total: number;
  /** false when the school has nothing this rule applies to (e.g. no shared teachers): not counted in the total */
  applicable: boolean;
}

export interface QualityReport {
  /** weighted 0-100 */
  total: number;
  components: QualityComponent[];
}

interface Slot {
  sectionId: string;
  day: number;
  p: number;
  subjects: Set<string>;
  staff: Set<string>;
}

/** Context the scorer needs from the generator input. */
export interface QualityContext {
  days: number[];
  periodsPerDay: (sectionId: string, day: number) => number;
  coreSubjects: Set<string>;
  classTeacher: Map<string, string | null>;
  /** section|subject -> room type of the allocation */
  roomTypeOf: Map<string, string | null>;
  /** teacher -> slots at another branch */
  otherBranch: Map<string, { day: number; periodSeq: number }[]>;
}

export function qualityContext(input: GenInput): QualityContext {
  const sec = new Map(input.sections.map((s) => [s.id, s]));
  const coreSubjects = new Set<string>();
  const roomTypeOf = new Map<string, string | null>();
  for (const a of input.allocations) {
    if (a.isCore !== false) coreSubjects.add(a.subjectId);
    if (!roomTypeOf.get(`${a.sectionId}|${a.subjectId}`)) roomTypeOf.set(`${a.sectionId}|${a.subjectId}`, a.roomType ?? null);
  }
  for (const b of input.blocks ?? []) {
    for (const l of b.lessons) for (const s of b.sectionIds) if (l.roomType) roomTypeOf.set(`${s}|${l.subjectId}`, l.roomType);
  }
  const otherBranch = new Map<string, { day: number; periodSeq: number }[]>();
  for (const [id, t] of Object.entries(input.teachers)) if (t.otherBranch?.length) otherBranch.set(id, t.otherBranch);
  return {
    days: input.days,
    periodsPerDay: (s, d) => {
      const x = sec.get(s);
      if (!x) return 0;
      return typeof x.periodsPerDay === 'number' ? x.periodsPerDay : x.periodsPerDay[d] ?? 0;
    },
    coreSubjects,
    classTeacher: new Map(input.sections.map((s) => [s.id, s.classTeacherId ?? null])),
    roomTypeOf,
    otherBranch,
  };
}

const pct = (issues: number, total: number) => (total <= 0 ? 100 : Math.max(0, Math.min(100, Math.round((1 - issues / total) * 1000) / 10)));

/**
 * Scores a timetable. `entries` are generator entries (or published rows mapped to that shape); fixed slots are ignored.
 */
export function scoreTimetable(input: GenInput, entries: GenEntry[], weights: QualityWeights, rulesIn?: Partial<QualityRules> | null, ctxIn?: QualityContext): QualityReport {
  const rules = withRules(rulesIn);
  const ctx = ctxIn ?? qualityContext(input);
  const heavy = rules.heavySubjectIds.length ? new Set(rules.heavySubjectIds) : ctx.coreSubjects;
  const pe = new Set(rules.peSubjectIds);
  const labTypes = new Set(rules.labRoomTypes);

  // ---------------------------------------------------------------- section slots
  const slots = new Map<string, Slot>();
  for (const e of entries) {
    if (e.fixedLabel || !e.subjectId) continue;
    const k = `${e.sectionId}|${e.day}|${e.periodSeq}`;
    let s = slots.get(k);
    if (!s) slots.set(k, (s = { sectionId: e.sectionId, day: e.day, p: e.periodSeq, subjects: new Set(), staff: new Set() }));
    s.subjects.add(e.subjectId);
    if (e.staffId) s.staff.add(e.staffId);
  }
  const slotList = [...slots.values()];

  // core early (weighted by how late)
  let coreLate = 0;
  let coreTotal = 0;
  let coreLessons = 0;
  let coreLateLessons = 0;
  for (const s of slotList) {
    if (![...s.subjects].some((x) => ctx.coreSubjects.has(x))) continue;
    const max = Math.max(1, ctx.periodsPerDay(s.sectionId, s.day) - rules.coreBefore);
    coreTotal += max;
    coreLessons++;
    if (s.p > rules.coreBefore) {
      coreLate += s.p - rules.coreBefore;
      coreLateLessons++;
    }
  }

  // heavy in the last period + class teacher first, per section-day
  const sectionDays = new Map<string, Slot[]>();
  for (const s of slotList) {
    const k = `${s.sectionId}|${s.day}`;
    const l = sectionDays.get(k);
    if (l) l.push(s);
    else sectionDays.set(k, [s]);
  }
  let heavyLast = 0;
  let lastTotal = 0;
  let ctFirstIssues = 0;
  let ctFirstTotal = 0;
  for (const [k, list] of sectionDays) {
    const [sec, dayS] = k.split('|');
    const last = ctx.periodsPerDay(sec!, Number(dayS));
    const lastSlot = list.find((s) => s.p === last);
    if (lastSlot) {
      lastTotal++;
      if ([...lastSlot.subjects].some((x) => heavy.has(x))) heavyLast++;
    }
    const ct = ctx.classTeacher.get(sec!);
    if (ct) {
      const first = list.find((s) => s.p === 1);
      if (first) {
        ctFirstTotal++;
        if (!first.staff.has(ct)) ctFirstIssues++;
      }
    }
  }

  // PE right after lunch
  let peTotal = 0;
  let peAfter = 0;
  for (const s of slotList) {
    if (![...s.subjects].some((x) => pe.has(x))) continue;
    peTotal++;
    if (rules.lunchAfter !== null && s.p === rules.lunchAfter + 1) peAfter++;
  }

  // spread, lab doubles, continuity: per section-subject
  const bySecSubj = new Map<string, { day: number; p: number; staff: string | null }[]>();
  for (const e of entries) {
    if (e.fixedLabel || !e.subjectId) continue;
    const k = `${e.sectionId}|${e.subjectId}`;
    const l = bySecSubj.get(k);
    const x = { day: e.day, p: e.periodSeq, staff: e.staffId };
    if (l) l.push(x);
    else bySecSubj.set(k, [x]);
  }
  let spreadIssues = 0;
  let spreadTotal = 0;
  let labTotal = 0;
  let labSingle = 0;
  let contTotal = 0;
  let contIssues = 0;
  for (const [k, list] of bySecSubj) {
    const slotsOf = [...new Map(list.map((x) => [`${x.day}:${x.p}`, x])).values()];
    const perDay = new Map<number, number[]>();
    for (const x of slotsOf) perDay.set(x.day, [...(perDay.get(x.day) ?? []), x.p]);
    let doubles = 0;
    for (const ps of perDay.values()) {
      ps.sort((a, b) => a - b);
      for (let i = 1; i < ps.length; i++) if (ps[i]! - ps[i - 1]! === 1) doubles++;
    }
    const ideal = Math.min(slotsOf.length - doubles, ctx.days.length);
    spreadTotal += ideal;
    spreadIssues += Math.max(0, ideal - perDay.size);
    const rt = ctx.roomTypeOf.get(k);
    if (rt && labTypes.has(rt)) {
      for (const ps of perDay.values()) {
        for (const p of ps) {
          labTotal++;
          if (!ps.includes(p - 1) && !ps.includes(p + 1)) labSingle++;
        }
      }
    }
    // continuity: lessons not taught by the section's main teacher of the subject (co-teaching slots excluded)
    const bySlot = new Map<string, Set<string>>();
    for (const x of list) if (x.staff) bySlot.set(`${x.day}:${x.p}`, (bySlot.get(`${x.day}:${x.p}`) ?? new Set()).add(x.staff));
    const freq = new Map<string, number>();
    for (const set of bySlot.values()) for (const st of set) freq.set(st, (freq.get(st) ?? 0) + 1);
    const main = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    for (const set of bySlot.values()) {
      contTotal++;
      if (main && !set.has(main)) contIssues++;
    }
  }

  // ---------------------------------------------------------------- teacher days
  const teacherDays = new Map<string, Set<number>>();
  for (const e of entries) {
    if (e.fixedLabel || !e.staffId) continue;
    const k = `${e.staffId}|${e.day}`;
    const set = teacherDays.get(k);
    if (set) set.add(e.periodSeq);
    else teacherDays.set(k, new Set([e.periodSeq]));
  }
  let gaps = 0;
  let teaching = 0;
  let consecDays = 0;
  let travelDays = 0;
  let sharedDays = 0;
  const perTeacher = new Map<string, Map<number, number>>();
  for (const [k, set] of teacherDays) {
    const [st, dayS] = k.split('|');
    const day = Number(dayS);
    const ps = [...set].sort((a, b) => a - b);
    teaching += ps.length;
    gaps += ps[ps.length - 1]! - ps[0]! + 1 - ps.length;
    let run = 1;
    let worst = 1;
    for (let i = 1; i < ps.length; i++) {
      run = ps[i]! - ps[i - 1]! === 1 ? run + 1 : 1;
      worst = Math.max(worst, run);
    }
    if (worst > rules.maxConsecutive) consecDays++;
    const other = ctx.otherBranch.get(st!);
    if (other) {
      sharedDays++;
      if (other.some((o) => o.day === day)) travelDays++;
    }
    const m = perTeacher.get(st!) ?? new Map<number, number>();
    m.set(day, ps.length);
    perTeacher.set(st!, m);
  }
  let unbalanced = 0;
  for (const m of perTeacher.values()) {
    const loads = ctx.days.map((d) => m.get(d) ?? 0);
    if (Math.max(...loads) - Math.min(...loads) > 3) unbalanced++;
  }

  const comps: Omit<QualityComponent, 'weight'>[] = [
    { key: 'core_early', score: pct(coreLate, coreTotal), issues: coreLateLessons, total: coreLessons, applicable: coreLessons > 0 },
    { key: 'heavy_last', score: pct(heavyLast, lastTotal), issues: heavyLast, total: lastTotal, applicable: lastTotal > 0 },
    { key: 'lab_double', score: pct(labSingle, labTotal), issues: labSingle, total: labTotal, applicable: labTotal > 0 },
    { key: 'spread', score: pct(spreadIssues, spreadTotal), issues: spreadIssues, total: spreadTotal, applicable: spreadTotal > 0 },
    { key: 'teacher_gaps', score: pct(gaps, teaching / 2), issues: gaps, total: teaching, applicable: teaching > 0 },
    { key: 'pe_after_lunch', score: pct(peAfter, peTotal), issues: peAfter, total: peTotal, applicable: peTotal > 0 && rules.lunchAfter !== null },
    { key: 'consecutive', score: pct(consecDays, teacherDays.size), issues: consecDays, total: teacherDays.size, applicable: teacherDays.size > 0 },
    { key: 'continuity', score: pct(contIssues, contTotal), issues: contIssues, total: contTotal, applicable: contTotal > 0 },
    { key: 'travel', score: pct(travelDays, sharedDays), issues: travelDays, total: sharedDays, applicable: sharedDays > 0 },
    { key: 'balanced_days', score: pct(unbalanced, perTeacher.size), issues: unbalanced, total: perTeacher.size, applicable: perTeacher.size > 0 },
    { key: 'class_teacher_first', score: pct(ctFirstIssues, ctFirstTotal), issues: ctFirstIssues, total: ctFirstTotal, applicable: ctFirstTotal > 0 },
  ];
  const components = comps.map((c) => ({ ...c, weight: weights[c.key] ?? 0 }));
  return { total: weightedTotal(components), components };
}

export function weightedTotal(components: QualityComponent[], weights?: QualityWeights): number {
  let sw = 0;
  let s = 0;
  for (const c of components) {
    if (!c.applicable) continue;
    const w = weights ? weights[c.key] ?? 0 : c.weight;
    sw += w;
    s += w * c.score;
  }
  return sw ? Math.round((s / sw) * 10) / 10 : 100;
}

/** The same report re-weighted (e.g. an option's own profile weights). */
export function reweight(r: QualityReport, weights: QualityWeights): QualityReport {
  const components = r.components.map((c) => ({ ...c, weight: weights[c.key] ?? 0 }));
  return { total: weightedTotal(components), components };
}

export interface QualityDelta {
  total: number;
  components: { key: QualityKey; before: number; after: number; issuesBefore: number; issuesAfter: number }[];
}

/** What changed between two reports (only components that moved). Positive total = better. */
export function qualityDelta(before: QualityReport, after: QualityReport): QualityDelta {
  const b = new Map(before.components.map((c) => [c.key, c]));
  const components = after.components
    .map((c) => ({ key: c.key, before: b.get(c.key)?.score ?? 100, after: c.score, issuesBefore: b.get(c.key)?.issues ?? 0, issuesAfter: c.issues }))
    .filter((x) => x.before !== x.after || x.issuesBefore !== x.issuesAfter);
  return { total: Math.round((after.total - before.total) * 10) / 10, components };
}

// ---------------------------------------------------------------- local cost (optimiser)
/**
 * Cost weights the optimiser uses for its incremental moves; derived from the quality weights so a profile that cares
 * about teachers moves lessons to close teachers' gaps, and one that cares about students moves core lessons earlier.
 */
export interface LocalCostWeights {
  coreLate: number;
  heavyLast: number;
  peAfterLunch: number;
  ctFirst: number;
  repeat: number;
  gap: number;
  consecutive: number;
  balance: number;
  travel: number;
}

export function localCostWeights(w: QualityWeights): LocalCostWeights {
  return {
    coreLate: w.core_early * 0.6,
    heavyLast: w.heavy_last * 2,
    peAfterLunch: w.pe_after_lunch * 3,
    ctFirst: w.class_teacher_first * 1.5,
    repeat: w.spread * 4,
    gap: w.teacher_gaps * 1.5,
    consecutive: w.consecutive * 3,
    balance: w.balanced_days * 0.25,
    travel: w.travel * 2,
  };
}
