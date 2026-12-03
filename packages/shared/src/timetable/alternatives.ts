/**
 * Three alternative timetables with different weight profiles (balanced / teacher-friendly / student-friendly), each
 * optimised with its own weights, scored with the school's weights, and compared in words (docs/timetable-specialty.md).
 */
import { generateTimetable, type GenInput, type GenResult } from './generator';
import { QUALITY_KEYS, STUDENT_KEYS, TEACHER_KEYS, reweight, scoreTimetable, withRules, type QualityKey, type QualityReport, type QualityRules, type QualityWeights } from './quality';
import { applyRules, withLabDoubles } from './structures';

export const PROFILES = ['balanced', 'teacher_friendly', 'student_friendly'] as const;
export type Profile = (typeof PROFILES)[number];

/** The profile's weights: teacher-friendly raises teacher preferences and lowers student ones, and the other way round. */
export function profileWeights(base: QualityWeights, profile: Profile): QualityWeights {
  const w = { ...base };
  if (profile === 'balanced') return w;
  const up = profile === 'teacher_friendly' ? TEACHER_KEYS : STUDENT_KEYS;
  const down = profile === 'teacher_friendly' ? STUDENT_KEYS : TEACHER_KEYS;
  for (const k of up) w[k] = Math.min(10, Math.max(2, base[k]) * 2.5);
  for (const k of down) w[k] = base[k] * 0.5;
  return w;
}

export interface TimetableOption {
  profile: Profile;
  seed: number;
  weights: QualityWeights;
  result: GenResult;
  /** scored with the school's own weights (comparable across options) */
  quality: QualityReport;
  /** scored with the option's profile weights */
  profileQuality: QualityReport;
}

export interface TradeoffItem {
  key: QualityKey;
  /** issues in this option and in the option compared with */
  issues: number;
  otherIssues: number;
  /** score points better (+) or worse (-) than the other option */
  delta: number;
}

export interface Tradeoff {
  profile: Profile;
  vs: Profile;
  totalDelta: number;
  unplacedDelta: number;
  /** where this option is better, best first */
  better: TradeoffItem[];
  /** where it is worse, worst first */
  worse: TradeoffItem[];
}

export interface OptionsResult {
  options: TimetableOption[];
  tradeoffs: Tradeoff[];
  /** the option with the best school-weighted score (fewest unplaced periods first) */
  recommended: Profile;
}

export interface OptionsInput {
  weights: QualityWeights;
  rules?: Partial<QualityRules> | null;
  seed?: number;
  iterations?: number;
  timeBudgetMs?: number;
  profiles?: Profile[];
}

/** Generates one optimised timetable per profile. Deterministic for a given seed. */
export function generateOptions(input: GenInput, o: OptionsInput): OptionsResult {
  const rules = withRules(o.rules);
  const base = applyRules(input, rules);
  const options: TimetableOption[] = [];
  (o.profiles ?? [...PROFILES]).forEach((profile, i) => {
    const weights = profileWeights(o.weights, profile);
    const seed = (o.seed ?? 20261204) + i * 7919;
    // a profile that cares about practicals asks for lab doubles (the generator falls back to singles when one cannot fit)
    const inp = weights.lab_double >= 7 ? withLabDoubles(base, rules) : base;
    const result = generateTimetable({ ...inp, optimize: { weights, rules, seed, iterations: o.iterations, timeBudgetMs: o.timeBudgetMs } });
    const quality = scoreTimetable(input, result.entries, o.weights, rules);
    options.push({ profile, seed, weights, result, quality, profileQuality: reweight(quality, weights) });
  });
  const tradeoffs: Tradeoff[] = [];
  for (const a of options) for (const b of options) if (a !== b) tradeoffs.push(compareOptions(a, b));
  const unplacedOf = (x: TimetableOption) => x.result.unplaced.reduce((n, u) => n + u.periods, 0);
  const recommended = [...options].sort((a, b) => unplacedOf(a) - unplacedOf(b) || b.quality.total - a.quality.total)[0]?.profile ?? 'balanced';
  return { options, tradeoffs, recommended };
}

/** How option a differs from option b, component by component (only differences that matter). */
export function compareOptions(a: Pick<TimetableOption, 'profile' | 'quality' | 'result'>, b: Pick<TimetableOption, 'profile' | 'quality' | 'result'>): Tradeoff {
  const bc = new Map(b.quality.components.map((c) => [c.key, c]));
  const items: TradeoffItem[] = [];
  for (const c of a.quality.components) {
    const o = bc.get(c.key);
    if (!o || !c.applicable) continue;
    const delta = Math.round((c.score - o.score) * 10) / 10;
    if (Math.abs(delta) < 0.5 && c.issues === o.issues) continue;
    items.push({ key: c.key, issues: c.issues, otherIssues: o.issues, delta });
  }
  const weightOf = (k: QualityKey) => a.quality.components.find((c) => c.key === k)?.weight ?? 1;
  const unplaced = (x: Pick<TimetableOption, 'result'>) => x.result.unplaced.reduce((n, u) => n + u.periods, 0);
  return {
    profile: a.profile,
    vs: b.profile,
    totalDelta: Math.round((a.quality.total - b.quality.total) * 10) / 10,
    unplacedDelta: unplaced(a) - unplaced(b),
    better: items.filter((x) => x.delta > 0).sort((x, y) => y.delta * weightOf(y.key) - x.delta * weightOf(x.key)),
    worse: items.filter((x) => x.delta < 0).sort((x, y) => x.delta * weightOf(x.key) - y.delta * weightOf(y.key)),
  };
}

/** Keys used in the plain-language trade-off lines (packages/shared/src/i18n/source/*timetable*.txt). */
export const TRADEOFF_KEYS = QUALITY_KEYS.map((k) => `ttq.${k}.unit`);
