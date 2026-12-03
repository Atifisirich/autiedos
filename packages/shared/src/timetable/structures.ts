/**
 * Special structures on top of the generator input (docs/timetable-specialty.md): school rules that become hard
 * constraints (PE never right after lunch), lab double periods, exam-week / short-day patterns, travel buffers for
 * teachers shared across branches. Elective blocks and ability sets are GenInput.blocks (expanded by the generator).
 */
import type { GenInput } from './generator';
import { withRules, type QualityRules } from './quality';

/** Turns the hard parts of the school's rules into generator constraints. */
export function applyRules(input: GenInput, rulesIn?: Partial<QualityRules> | null): GenInput {
  const rules = withRules(rulesIn);
  const out: GenInput = { ...input };
  if (rules.peNeverAfterLunch && rules.lunchAfter !== null && rules.peSubjectIds.length) {
    out.blockedSubjectSlots = [...(input.blockedSubjectSlots ?? []), ...rules.peSubjectIds.map((subjectId) => ({ subjectId, day: null, periodSeq: rules.lunchAfter! + 1 }))];
  }
  if (rules.travelPeriods >= 0) {
    out.teachers = Object.fromEntries(Object.entries(input.teachers).map(([id, t]) => [id, t.otherBranch?.length && t.travelPeriods === undefined ? { ...t, travelPeriods: rules.travelPeriods } : t]));
  }
  return out;
}

/** Labs / practicals as double periods: lab allocations without doubles get floor(periods / 2) doubles. */
export function withLabDoubles(input: GenInput, rulesIn?: Partial<QualityRules> | null): GenInput {
  const labs = new Set(withRules(rulesIn).labRoomTypes);
  return {
    ...input,
    allocations: input.allocations.map((a) => (a.roomType && labs.has(a.roomType) && !(a.doublePeriods ?? 0) && a.periodsPerWeek >= 2 ? { ...a, doublePeriods: Math.floor(a.periodsPerWeek / 2) } : a)),
  };
}

/**
 * A day pattern (exam week, short Saturday, half day): at most `pattern[day]` teaching periods on that day.
 * Days not in the pattern keep their periods; 0 removes the day.
 */
export function withDayPattern(input: GenInput, pattern: Record<number, number>): GenInput {
  return {
    ...input,
    days: input.days.filter((d) => pattern[d] === undefined || pattern[d]! > 0),
    sections: input.sections.map((s) => {
      const per: Record<number, number> = {};
      for (const d of input.days) {
        const n = typeof s.periodsPerDay === 'number' ? s.periodsPerDay : s.periodsPerDay[d] ?? 0;
        per[d] = pattern[d] === undefined ? n : Math.min(n, pattern[d]!);
      }
      return { ...s, periodsPerDay: per };
    }),
    fixedSlots: (input.fixedSlots ?? []).filter((f) => pattern[f.day] === undefined || f.periodSeq <= pattern[f.day]!),
  };
}

/** Teaching periods a section has in a week (to check that a pattern still fits the allocations). */
export function weeklyCapacity(input: GenInput, sectionId: string): number {
  const s = input.sections.find((x) => x.id === sectionId);
  if (!s) return 0;
  return input.days.reduce((n, d) => n + (typeof s.periodsPerDay === 'number' ? s.periodsPerDay : s.periodsPerDay[d] ?? 0), 0);
}

/** Periods each section must be taught in a week (blocks count once per section). */
export function weeklyDemand(input: GenInput): Map<string, number> {
  const m = new Map<string, number>();
  const seenGroup = new Set<string>();
  for (const a of input.allocations) {
    const g = a.unitKey ?? (a.groupKey ? `${a.sectionId}|${a.groupKey}` : a.id);
    const k = `${a.sectionId}|${g}`;
    if (seenGroup.has(k)) continue;
    seenGroup.add(k);
    m.set(a.sectionId, (m.get(a.sectionId) ?? 0) + a.periodsPerWeek);
  }
  for (const b of input.blocks ?? []) for (const s of b.sectionIds) m.set(s, (m.get(s) ?? 0) + b.periodsPerWeek);
  return m;
}
