/**
 * Plan quality checks (lesson planning specialty): Bloom's-level balance meter, objective-to-assessment alignment and
 * the plan-quality rubric (alignment, timing, differentiation, assessment). Pure; used by the validators
 * (validatePlan quality option), the review screen and the coordinator dashboard.
 */
import type { DailyPlan, PlanIssue } from './plan';

const LEVELS = ['remember', 'understand', 'apply', 'analyse', 'evaluate', 'create'] as const;
export type BloomLevel = (typeof LEVELS)[number];
const HIGHER = new Set<BloomLevel>(['analyse', 'evaluate', 'create']);

export interface BloomBalance {
  counts: Record<BloomLevel, number>;
  total: number;
  /** Share of analyse / evaluate / create items, 0..100. */
  higherPct: number;
  /** Share of remember / understand items. */
  lowerPct: number;
  verdict: 'balanced' | 'too_low' | 'too_high' | 'empty';
}

/** Bloom spread over the objectives, the questions that carry a level and (optionally) material items. */
export function bloomBalance(levels: (string | null | undefined)[], target: { higherMin?: number; higherMax?: number } = {}): BloomBalance {
  const counts = Object.fromEntries(LEVELS.map((l) => [l, 0])) as Record<BloomLevel, number>;
  let total = 0;
  for (const l of levels) {
    if (!l || !(LEVELS as readonly string[]).includes(l)) continue;
    counts[l as BloomLevel]++;
    total++;
  }
  const higher = LEVELS.filter((l) => HIGHER.has(l)).reduce((s, l) => s + counts[l], 0);
  const lower = counts.remember + counts.understand;
  const higherPct = total ? Math.round((higher / total) * 100) : 0;
  const lowerPct = total ? Math.round((lower / total) * 100) : 0;
  const min = target.higherMin ?? 25;
  const max = target.higherMax ?? 80;
  const verdict = !total ? 'empty' : higherPct < min ? 'too_low' : higherPct > max ? 'too_high' : 'balanced';
  return { counts, total, higherPct, lowerPct, verdict };
}

/** Levels of a plan: every objective, plus every question that states its level (lower questions count as understand). */
export function planBloomLevels(plan: Pick<DailyPlan, 'objectives' | 'questions'>): string[] {
  return [...plan.objectives.map((o) => o.bloom), ...plan.questions.map((q) => q.bloom ?? (q.level === 'higher' ? 'analyse' : 'understand'))];
}

const STOP = new Set(['about', 'their', 'there', 'which', 'these', 'those', 'using', 'with', 'from', 'into', 'that', 'this', 'what', 'when', 'where', 'write', 'explain', 'describe', 'identify', 'students', 'student']);
const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3 && !STOP.has(w)));

export interface AlignmentResult {
  /** Objective indexes with at least one assessment item (exit ticket, question or material item). */
  assessed: number[];
  unassessed: number[];
  /** Assessment items that serve no objective. */
  orphanItems: number;
  /** assessed / objectives, 0..100. */
  pct: number;
}

/**
 * Objective-to-assessment alignment. An item serves the objectives it lists in `objectives` (or `objective`); an item
 * without a list is matched by shared key words with an objective (two words, or one for short objectives).
 */
export function alignmentCheck(objectives: { text: string }[], items: { text: string; objectives?: number[]; objective?: number | null }[]): AlignmentResult {
  const ow = objectives.map((o) => words(o.text));
  const assessed = new Set<number>();
  let orphanItems = 0;
  for (const it of items) {
    const explicit = it.objectives ?? (it.objective != null ? [it.objective] : null);
    if (explicit && explicit.length) {
      explicit.filter((k) => k >= 0 && k < objectives.length).forEach((k) => assessed.add(k));
      continue;
    }
    const iw = words(it.text);
    let hit = false;
    ow.forEach((w, k) => {
      const shared = [...w].filter((x) => iw.has(x)).length;
      if (shared >= Math.min(2, w.size)) {
        assessed.add(k);
        hit = true;
      }
    });
    if (!hit) orphanItems++;
  }
  const list = [...assessed].sort((a, b) => a - b);
  const unassessed = objectives.map((_, k) => k).filter((k) => !assessed.has(k));
  return { assessed: list, unassessed, orphanItems, pct: objectives.length ? Math.round((list.length / objectives.length) * 100) : 0 };
}

/** Assessment items of a plan: exit ticket and questions. */
export function planAssessmentItems(plan: Pick<DailyPlan, 'exit_ticket' | 'questions'>) {
  return [...plan.exit_ticket.map((e) => ({ text: `${e.question} ${e.answer}`, objectives: e.objectives })), ...plan.questions.map((q) => ({ text: q.text, objectives: q.objectives }))];
}

export function qualityIssues(plan: DailyPlan, q: { bloomHigherMin?: number; requireAlignment?: boolean }): PlanIssue[] {
  const out: PlanIssue[] = [];
  if (q.bloomHigherMin != null) {
    const b = bloomBalance(planBloomLevels(plan), { higherMin: q.bloomHigherMin });
    if (b.verdict === 'too_low') out.push({ code: 'bloom_imbalance', higherPct: b.higherPct, target: q.bloomHigherMin });
  }
  if (q.requireAlignment) for (const index of alignmentCheck(plan.objectives, planAssessmentItems(plan)).unassessed) out.push({ code: 'objective_unassessed', index });
  return out;
}

// ---------------------------------------------------------------- plan-quality rubric
export const QUALITY_CRITERIA = ['alignment', 'timing', 'differentiation', 'assessment'] as const;
export type QualityCriterion = (typeof QUALITY_CRITERIA)[number];
export type PlanQualityWeights = Record<QualityCriterion, number>;
export const DEFAULT_QUALITY_WEIGHTS: PlanQualityWeights = { alignment: 30, timing: 20, differentiation: 25, assessment: 25 };

export interface QualityScore {
  /** 0..4 per criterion */
  scores: Record<QualityCriterion, number>;
  /** Weighted total 0..100 */
  total: number;
  /** Reasons (i18n keys lesson2.qnote.*) */
  notes: string[];
}

export function weightedQuality(scores: Record<QualityCriterion, number>, weights: PlanQualityWeights = DEFAULT_QUALITY_WEIGHTS): number {
  const wsum = QUALITY_CRITERIA.reduce((s, c) => s + Math.max(0, weights[c] ?? 0), 0) || 1;
  return Math.round(QUALITY_CRITERIA.reduce((s, c) => s + (Math.min(4, Math.max(0, scores[c])) / 4) * Math.max(0, weights[c] ?? 0), 0) * (100 / wsum));
}

/** Automatic rubric score; a coordinator can override each criterion on review. */
export function planQuality(plan: DailyPlan, opts: { totalMinutes: number; weights?: PlanQualityWeights; bloomHigherMin?: number }): QualityScore {
  const notes: string[] = [];
  // alignment: objectives mapped to outcomes and assessed
  const al = alignmentCheck(plan.objectives, planAssessmentItems(plan));
  const mapped = plan.objectives.filter((o) => o.outcome_codes.length).length / Math.max(1, plan.objectives.length);
  const alignment = Math.round((al.pct / 100) * 3 + mapped);
  if (al.unassessed.length) notes.push('lesson2.qnote.unassessed');
  if (mapped < 1) notes.push('lesson2.qnote.unmapped');
  // timing: exact total, at least 3 phases, no phase above 60 %, opening and closure present
  const sum = plan.flow.reduce((s, f) => s + f.minutes, 0);
  let timing = 4;
  if (sum !== opts.totalMinutes) (timing -= 2), notes.push('lesson2.qnote.timing');
  if (plan.flow.length < 3) (timing -= 1), notes.push('lesson2.qnote.fewPhases');
  if (plan.flow.some((f) => f.minutes > 0.6 * Math.max(1, sum))) (timing -= 1), notes.push('lesson2.qnote.longPhase');
  if (!plan.flow.some((f) => f.phase === 'closure')) (timing -= 1), notes.push('lesson2.qnote.noClosure');
  // differentiation: three distinct tiers with substance, grouping or EAL / SEN notes add to it
  const d = plan.differentiation;
  const tiers = [d.support, d.core, d.extension].filter((x) => x && x.trim().length >= 15);
  const differentiation = tiers.length + (new Set([d.support, d.core, d.extension].map((x) => x.trim())).size === 3 ? 0 : -1) + (d.groups?.length || d.eal || d.sen ? 1 : 0);
  if (tiers.length < 3) notes.push('lesson2.qnote.thinTiers');
  // assessment: exit ticket with answers, higher-order questions, homework, Bloom balance
  let assessment = 0;
  if (plan.exit_ticket.length >= 1 && plan.exit_ticket.every((e) => e.answer.trim())) assessment++;
  if (plan.exit_ticket.length >= 2) assessment++;
  if (plan.questions.some((q) => q.level === 'higher')) assessment++;
  const bloom = bloomBalance(planBloomLevels(plan), { higherMin: opts.bloomHigherMin });
  if (bloom.verdict === 'balanced') assessment++;
  else notes.push('lesson2.qnote.bloom');
  if (!plan.exit_ticket.length) notes.push('lesson2.qnote.noExit');
  const clamp = (n: number) => Math.min(4, Math.max(0, n));
  const scores = { alignment: clamp(alignment), timing: clamp(timing), differentiation: clamp(differentiation), assessment: clamp(assessment) };
  return { scores, total: weightedQuality(scores, opts.weights), notes };
}
