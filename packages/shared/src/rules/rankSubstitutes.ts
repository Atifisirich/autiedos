/**
 * Substitute ranking (PRD 5.4): same subject and wing first, then teaches that section,
 * then fewest substitutions this week, then this month, then lowest teaching load today.
 * Teachers busy, on duty, in exams, absent or at their daily limit are excluded.
 */
export interface SubSlot {
  sectionId: string;
  subjectId: string | null;
  wingId: string | null;
}

export interface SubCandidate {
  staffId: string;
  name: string;
  subjectIds: string[];
  wingId: string | null;
  sectionIds: string[];
  busy: boolean;
  onDuty: boolean;
  inExamDuty: boolean;
  absent: boolean;
  periodsToday: number;
  maxPeriodsDay: number;
  subsThisWeek: number;
  subsThisMonth: number;
}

export type ExclusionReason = 'busy' | 'on_duty' | 'exam_duty' | 'absent' | 'daily_limit';

export interface RankedSubstitute {
  staffId: string;
  name: string;
  rank: number;
  sameSubjectAndWing: boolean;
  teachesSection: boolean;
  subsThisWeek: number;
  subsThisMonth: number;
  periodsToday: number;
}

export function exclusionReason(c: SubCandidate): ExclusionReason | null {
  if (c.absent) return 'absent';
  if (c.busy) return 'busy';
  if (c.onDuty) return 'on_duty';
  if (c.inExamDuty) return 'exam_duty';
  if (c.periodsToday >= c.maxPeriodsDay) return 'daily_limit';
  return null;
}

export function rankSubstitutes(slot: SubSlot, candidates: SubCandidate[]): { ranked: RankedSubstitute[]; excluded: { staffId: string; reason: ExclusionReason }[] } {
  const excluded: { staffId: string; reason: ExclusionReason }[] = [];
  const eligible: (RankedSubstitute & { _k: number[] })[] = [];
  for (const c of candidates) {
    const reason = exclusionReason(c);
    if (reason) {
      excluded.push({ staffId: c.staffId, reason });
      continue;
    }
    const sameSubjectAndWing = !!slot.subjectId && c.subjectIds.includes(slot.subjectId) && !!slot.wingId && c.wingId === slot.wingId;
    const teachesSection = c.sectionIds.includes(slot.sectionId);
    eligible.push({
      staffId: c.staffId,
      name: c.name,
      rank: 0,
      sameSubjectAndWing,
      teachesSection,
      subsThisWeek: c.subsThisWeek,
      subsThisMonth: c.subsThisMonth,
      periodsToday: c.periodsToday,
      _k: [sameSubjectAndWing ? 0 : 1, teachesSection ? 0 : 1, c.subsThisWeek, c.subsThisMonth, c.periodsToday],
    });
  }
  eligible.sort((a, b) => {
    for (let i = 0; i < a._k.length; i++) {
      const d = a._k[i]! - b._k[i]!;
      if (d !== 0) return d;
    }
    return a.name.localeCompare(b.name) || a.staffId.localeCompare(b.staffId);
  });
  const ranked = eligible.map(({ _k, ...r }, i) => ({ ...r, rank: i + 1 }));
  return { ranked, excluded };
}

// ---------------------------------------------------------------- weighted ranking (docs/timetable-specialty.md)
/**
 * Weighted substitute ranking: subject match, free time today, fairness over the term (the fairness ledger),
 * familiarity with the class, consecutive load and travel between branches. Exclusions are the same as rankSubstitutes.
 * Each factor is 0..1 (1 = best) and is returned so the board can say why someone is first.
 */
export const SUB_FACTORS = ['subject', 'free', 'fairness', 'familiarity', 'consecutive', 'travel'] as const;
export type SubFactor = (typeof SUB_FACTORS)[number];
export type SubWeights = Record<SubFactor, number>;
export const DEFAULT_SUB_WEIGHTS: SubWeights = { subject: 5, free: 3, fairness: 5, familiarity: 3, consecutive: 3, travel: 2 };

export interface SubCandidateExt extends SubCandidate {
  /** substitutions taken this term */
  termSubs?: number;
  /** teaches the subject (any wing) */
  teachesSubject?: boolean;
  /** 0..1, e.g. 1 = class teacher or teaches the class, 0.5 = taught it this term */
  familiarity?: number;
  /** periods in a row the candidate would teach if assigned */
  runIfAssigned?: number;
  /** periods of travel to reach the class (shared teacher at another branch earlier in the day) */
  travelPeriods?: number;
  /** declined offers this term (shown, not used to punish) */
  declined?: number;
}

export interface WeightedSubstitute extends RankedSubstitute {
  score: number;
  factors: Record<SubFactor, number>;
  termSubs: number;
}

export function rankSubstitutesWeighted(
  slot: SubSlot,
  candidates: SubCandidateExt[],
  opts: { weights?: Partial<SubWeights>; maxConsecutive?: number } = {},
): { ranked: WeightedSubstitute[]; excluded: { staffId: string; reason: ExclusionReason }[] } {
  const w = { ...DEFAULT_SUB_WEIGHTS, ...(opts.weights ?? {}) };
  const cap = opts.maxConsecutive ?? 4;
  const excluded: { staffId: string; reason: ExclusionReason }[] = [];
  const eligible = candidates.filter((c) => {
    const r = exclusionReason(c);
    if (r) excluded.push({ staffId: c.staffId, reason: r });
    return !r;
  });
  const term = eligible.map((c) => c.termSubs ?? c.subsThisMonth);
  const lo = Math.min(...term, 0);
  const hi = Math.max(...term, 0);
  const sw = SUB_FACTORS.reduce((n, k) => n + Math.max(0, w[k]), 0) || 1;
  const ranked = eligible
    .map((c) => {
      const teaches = !!slot.subjectId && (c.teachesSubject ?? c.subjectIds.includes(slot.subjectId));
      const sameWing = !!slot.wingId && c.wingId === slot.wingId;
      const teachesSection = c.sectionIds.includes(slot.sectionId);
      const termSubs = c.termSubs ?? c.subsThisMonth;
      const run = c.runIfAssigned ?? 1;
      const factors: Record<SubFactor, number> = {
        subject: teaches && sameWing ? 1 : teaches ? 0.7 : sameWing ? 0.3 : 0,
        free: Math.max(0, 1 - c.periodsToday / Math.max(1, c.maxPeriodsDay)),
        fairness: hi === lo ? 1 : 1 - (termSubs - lo) / (hi - lo),
        familiarity: c.familiarity ?? (teachesSection ? 1 : 0),
        consecutive: run > cap ? 0 : 1 - (run - 1) / Math.max(1, cap),
        travel: c.travelPeriods ? Math.max(0, 1 - c.travelPeriods / 3) : 1,
      };
      const score = Math.round((SUB_FACTORS.reduce((n, k) => n + Math.max(0, w[k]) * factors[k], 0) / sw) * 1000) / 10;
      return {
        staffId: c.staffId,
        name: c.name,
        rank: 0,
        sameSubjectAndWing: teaches && sameWing,
        teachesSection,
        subsThisWeek: c.subsThisWeek,
        subsThisMonth: c.subsThisMonth,
        periodsToday: c.periodsToday,
        termSubs,
        score,
        factors,
      };
    })
    .sort((a, b) => b.score - a.score || a.termSubs - b.termSubs || a.name.localeCompare(b.name) || a.staffId.localeCompare(b.staffId))
    .map((r, i) => ({ ...r, rank: i + 1 }));
  return { ranked, excluded };
}

/**
 * Fairness ledger over a term: substitutions taken against each teacher's fair share. The fair share of the term's
 * substitutions is proportional to free periods (max per week - teaching load), so a lightly loaded teacher is expected
 * to take more. balance > 0 = took more than the share.
 */
export interface LedgerRow {
  staffId: string;
  name: string;
  taken: number;
  declined: number;
  teachingLoad: number;
  maxPerWeek: number;
}

export interface LedgerLine extends LedgerRow {
  freePerWeek: number;
  expected: number;
  balance: number;
}

export function fairnessLedger(rows: LedgerRow[]): { lines: LedgerLine[]; total: number; index: number } {
  const total = rows.reduce((n, r) => n + r.taken, 0);
  const free = rows.map((r) => Math.max(0, r.maxPerWeek - r.teachingLoad));
  const freeSum = free.reduce((a, b) => a + b, 0);
  const lines = rows
    .map((r, i) => {
      const expected = freeSum ? Math.round(((total * free[i]!) / freeSum) * 10) / 10 : 0;
      return { ...r, freePerWeek: free[i]!, expected, balance: Math.round((r.taken - expected) * 10) / 10 };
    })
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  // Jain's index over taken / expected (teachers with a share only)
  const ratios = lines.filter((l) => l.expected > 0).map((l) => l.taken / l.expected);
  const s = ratios.reduce((a, b) => a + b, 0);
  const sq = ratios.reduce((a, b) => a + b * b, 0);
  return { lines, total, index: ratios.length && sq ? Math.round(((s * s) / (ratios.length * sq)) * 1000) / 1000 : 1 };
}

/** The next teacher to offer a substitution to: the best-ranked one who has not had an offer for it yet. */
export function nextOfferCandidate(ranked: { staffId: string }[], offers: { staffId: string; status: string }[], unavailable: string[] = []): string | null {
  const tried = new Set([...offers.map((o) => o.staffId), ...unavailable]);
  return ranked.find((r) => !tried.has(r.staffId))?.staffId ?? null;
}
