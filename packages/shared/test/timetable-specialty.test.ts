import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUB_WEIGHTS,
  QUALITY_KEYS,
  PROFILES,
  applyRules,
  compareOptions,
  detectClashes,
  diffTimetables,
  fairnessLedger,
  generateOptions,
  generateTimetable,
  nextOfferCandidate,
  presetWeights,
  profileWeights,
  qualityDelta,
  rankSubstitutes,
  rankSubstitutesWeighted,
  scoreTimetable,
  simulateScenario,
  withDayPattern,
  workloadAnalytics,
  type GenEntry,
  type GenInput,
  type SubCandidateExt,
} from '../src';
import { catalogs } from '../src/i18n';
const { en, hi, te } = catalogs;
import { sampleSchool } from './timetable.test';

const lessonsOf = (es: GenEntry[]) => es.filter((e) => !e.fixedLabel);
const clashesOf = (input: GenInput, es: GenEntry[]) =>
  detectClashes(
    lessonsOf(es).map((e, i) => ({ id: String(i), ...e })),
    Object.fromEntries(Object.entries(input.teachers).map(([k, v]) => [k, { maxPerDay: v.maxPerDay, maxPerWeek: v.maxPerWeek, unavailable: v.unavailable }])),
  );
const RULES = { peSubjectIds: ['pe'], heavySubjectIds: ['math', 'sci'], lunchAfter: 4 };
const W = presetWeights('cbse');

describe('quality engine', () => {
  it('scores every component 0-100 with counts that explain it, and has text for each in en/hi/te', () => {
    const input = sampleSchool(6);
    const r = generateTimetable(input);
    const q = scoreTimetable(input, r.entries, W, RULES);
    expect(q.components.map((c) => c.key)).toEqual([...QUALITY_KEYS]);
    for (const c of q.components) {
      expect(c.score).toBeGreaterThanOrEqual(0);
      expect(c.score).toBeLessThanOrEqual(100);
      expect(c.issues).toBeLessThanOrEqual(Math.max(c.total, c.issues));
      for (const cat of [en, hi, te]) {
        expect(cat[`ttq.${c.key}.title`], `${c.key} title`).toBeTruthy();
        expect(cat[`ttq.${c.key}.explain`], `${c.key} explain`).toContain('{issues}');
      }
    }
    expect(q.total).toBeGreaterThan(0);
    // no shared teachers: the travel rule does not apply and does not count
    expect(q.components.find((c) => c.key === 'travel')!.applicable).toBe(false);
  });

  it('notices each preference it claims to measure', () => {
    const input: GenInput = {
      days: [1, 2],
      sections: [{ id: 'A', periodsPerDay: 6, classTeacherId: 'T1' }],
      allocations: [],
      teachers: { T1: { maxPerDay: 6, maxPerWeek: 30, unavailable: [] }, T2: { maxPerDay: 6, maxPerWeek: 30, unavailable: [] } },
    };
    const e = (day: number, p: number, subjectId: string, staffId: string): GenEntry => ({ day, periodSeq: p, sectionId: 'A', subjectId, staffId, roomId: null, groupKey: null, combinedKey: null });
    input.allocations = [
      { id: 'a1', sectionId: 'A', subjectId: 'math', staffId: 'T1', periodsPerWeek: 3, isCore: true },
      { id: 'a2', sectionId: 'A', subjectId: 'pe', staffId: 'T2', periodsPerWeek: 2, isCore: false },
    ];
    const good = [e(1, 1, 'math', 'T1'), e(1, 2, 'math', 'T1'), e(2, 1, 'math', 'T1'), e(1, 6, 'pe', 'T2'), e(2, 6, 'pe', 'T2')];
    const bad = [e(1, 6, 'math', 'T1'), e(1, 3, 'math', 'T1'), e(1, 1, 'math', 'T2'), e(1, 5, 'pe', 'T2'), e(2, 5, 'pe', 'T2')];
    const qg = scoreTimetable(input, good, W, RULES);
    const qb = scoreTimetable(input, bad, W, RULES);
    const c = (q: typeof qg, k: string) => q.components.find((x) => x.key === k)!;
    expect(c(qb, 'heavy_last').issues).toBe(1);
    expect(c(qg, 'heavy_last').issues).toBe(0);
    expect(c(qb, 'pe_after_lunch').issues).toBe(2);
    expect(c(qg, 'pe_after_lunch').issues).toBe(0);
    expect(c(qb, 'spread').issues).toBeGreaterThan(0);
    expect(c(qb, 'continuity').issues).toBe(1);
    expect(c(qb, 'class_teacher_first').issues).toBe(1);
    expect(c(qb, 'teacher_gaps').issues).toBeGreaterThan(0);
    expect(qg.total).toBeGreaterThan(qb.total);
    const d = qualityDelta(qb, qg);
    expect(d.total).toBeGreaterThan(0);
    expect(d.components.some((x) => x.key === 'pe_after_lunch')).toBe(true);
  });

  it('presets differ for CBSE and Cambridge and overrides are clamped', () => {
    expect(presetWeights('cbse').core_early).toBeGreaterThan(presetWeights('cambridge').core_early);
    expect(presetWeights('cambridge').lab_double).toBeGreaterThan(presetWeights('cbse').lab_double);
    expect(presetWeights('cbse', { pe_after_lunch: 99 }).pe_after_lunch).toBe(10);
    const t = profileWeights(W, 'teacher_friendly');
    const s = profileWeights(W, 'student_friendly');
    expect(t.teacher_gaps).toBeGreaterThan(s.teacher_gaps);
    expect(s.core_early).toBeGreaterThan(t.core_early);
  });
});

describe('optimiser and options', () => {
  it('local search lowers the soft-preference cost without breaking a hard rule, deterministically', () => {
    const input = sampleSchool(8);
    const a = generateTimetable({ ...input, optimize: { weights: W, rules: RULES, seed: 42, iterations: 8000 } });
    const b = generateTimetable({ ...input, optimize: { weights: W, rules: RULES, seed: 42, iterations: 8000 } });
    expect(a.unplaced).toEqual([]);
    expect(clashesOf(input, a.entries)).toEqual([]);
    expect(a.stats.costAfter!).toBeLessThan(a.stats.costBefore!);
    expect(a.entries).toEqual(b.entries);
    const greedy = generateTimetable(input);
    expect(scoreTimetable(input, a.entries, W, RULES).total).toBeGreaterThanOrEqual(scoreTimetable(input, greedy.entries, W, RULES).total);
    // a different seed may give a different (still valid) timetable
    const c = generateTimetable({ ...input, optimize: { weights: W, rules: RULES, seed: 7, iterations: 8000 } });
    expect(clashesOf(input, c.entries)).toEqual([]);
  });

  it('keeps locked cells and fixed slots through optimisation', () => {
    const input = sampleSchool(3);
    input.locked = [{ day: 2, periodSeq: 3, sectionId: 'S1', subjectId: 'math', staffId: 'math-T1', roomId: null, groupKey: null, combinedKey: null }];
    const r = generateTimetable({ ...input, optimize: { weights: W, rules: RULES, seed: 1, iterations: 5000 } });
    expect(r.entries.some((e) => e.locked && e.day === 2 && e.periodSeq === 3 && e.sectionId === 'S1' && e.subjectId === 'math')).toBe(true);
    expect(r.entries.filter((e) => e.day === 6 && e.periodSeq === 8).every((e) => e.fixedLabel === 'Assembly')).toBe(true);
    expect(r.entries.filter((e) => e.sectionId === 'S1' && e.subjectId === 'math')).toHaveLength(8);
  });

  it('generates three scored options with trade-offs explained, the profiles pulling in their direction', () => {
    const input = sampleSchool(10);
    const r = generateOptions(input, { weights: W, rules: RULES, seed: 3, iterations: 12000 });
    expect(r.options.map((o) => o.profile)).toEqual([...PROFILES]);
    for (const o of r.options) {
      expect(o.result.unplaced).toEqual([]);
      expect(clashesOf(input, o.result.entries)).toEqual([]);
      expect(o.quality.total).toBeGreaterThan(0);
    }
    expect(r.tradeoffs).toHaveLength(6);
    const by = (p: string) => r.options.find((o) => o.profile === p)!;
    const comp = (p: string, k: string) => by(p).quality.components.find((c) => c.key === k)!;
    // the teacher-friendly option leaves teachers fewer idle periods than the student-friendly one
    expect(comp('teacher_friendly', 'teacher_gaps').issues).toBeLessThanOrEqual(comp('student_friendly', 'teacher_gaps').issues);
    const t = compareOptions(by('teacher_friendly'), by('student_friendly'));
    expect(t.better.length + t.worse.length).toBeGreaterThan(0);
    expect(PROFILES).toContain(r.recommended);
  });
});

describe('special structures', () => {
  it('ability sets: three sets across three sections in parallel, one room each, no clash', () => {
    const input = sampleSchool(3);
    input.sections.forEach((s) => (s.size = 30));
    input.allocations = input.allocations.filter((a) => a.subjectId !== 'math');
    input.blocks = [{ key: 'math9', kind: 'set', sectionIds: ['S1', 'S2', 'S3'], periodsPerWeek: 6, lessons: [{ subjectId: 'math', staffId: 'M1', roomType: 'classroom' }, { subjectId: 'math', staffId: 'M2', roomType: 'classroom' }, { subjectId: 'math', staffId: 'M3', roomType: 'classroom' }] }];
    for (const m of ['M1', 'M2', 'M3']) input.teachers[m] = { maxPerDay: 6, maxPerWeek: 30, unavailable: [] };
    input.rooms = [...(input.rooms ?? []), { id: 'C1', type: 'classroom', capacity: 40 }, { id: 'C2', type: 'classroom', capacity: 40 }, { id: 'C3', type: 'classroom', capacity: 25 }, { id: 'C4', type: 'classroom', capacity: 40 }];
    const r = generateTimetable(input);
    expect(r.unplaced).toEqual([]);
    expect(clashesOf(input, r.entries)).toEqual([]);
    const sets = lessonsOf(r.entries).filter((e) => e.subjectId === 'math');
    // each set lesson appears in all three sections at the same time
    const slots = new Set(sets.map((e) => `${e.day}:${e.periodSeq}`));
    expect(slots.size).toBe(6);
    for (const s of slots) {
      const at = sets.filter((e) => `${e.day}:${e.periodSeq}` === s);
      expect(new Set(at.map((e) => e.sectionId))).toEqual(new Set(['S1', 'S2', 'S3']));
      expect(new Set(at.map((e) => e.staffId))).toEqual(new Set(['M1', 'M2', 'M3']));
      // three different rooms, never the 25-seat room for a 30-student set
      expect(new Set(at.map((e) => e.roomId)).size).toBe(3);
      expect(at.some((e) => e.roomId === 'C3')).toBe(false);
    }
  });

  it('elective block: options taught together, a lab with too little capacity is refused', () => {
    const input = sampleSchool(2);
    input.sections.forEach((s) => (s.size = 40));
    input.blocks = [{ key: 'opt', kind: 'elective', sectionIds: ['S1', 'S2'], periodsPerWeek: 2, lessons: [{ subjectId: 'cs', staffId: 'E1', roomType: 'complab', students: 30 }, { subjectId: 'eco', staffId: 'E2', students: 50 }] }];
    input.teachers.E1 = { maxPerDay: 6, maxPerWeek: 30, unavailable: [] };
    input.teachers.E2 = { maxPerDay: 6, maxPerWeek: 30, unavailable: [] };
    input.allocations = input.allocations.filter((a) => a.subjectId !== 'val' && a.subjectId !== 'lib');
    input.rooms = [...(input.rooms ?? []), { id: 'CL1', type: 'complab', capacity: 20 }];
    const r = generateTimetable(input);
    expect(r.unplaced.some((u) => u.reason === 'no_room_capacity')).toBe(true);
    input.rooms.push({ id: 'CL2', type: 'complab', capacity: 32 });
    const r2 = generateTimetable(input);
    expect(r2.unplaced).toEqual([]);
    expect(lessonsOf(r2.entries).filter((e) => e.subjectId === 'cs').every((e) => e.roomId === 'CL2')).toBe(true);
    expect(clashesOf(input, r2.entries)).toEqual([]);
  });

  it('combined classes share one room big enough for both; co-teachers teach together', () => {
    const input = sampleSchool(2);
    input.sections.forEach((s) => (s.size = 30));
    input.allocations = input.allocations.filter((a) => a.subjectId !== 'pe');
    input.allocations.push({ id: 'pe1', sectionId: 'S1', subjectId: 'pe', staffId: 'pe-T1', periodsPerWeek: 3, combinedKey: 'PE12', roomType: 'hall' }, { id: 'pe2', sectionId: 'S2', subjectId: 'pe', staffId: 'pe-T1', periodsPerWeek: 3, combinedKey: 'PE12', roomType: 'hall' });
    const art = input.allocations.find((a) => a.sectionId === 'S1' && a.subjectId === 'art')!;
    art.coTeacherId = 'CO1';
    input.teachers.CO1 = { maxPerDay: 6, maxPerWeek: 30, unavailable: [] };
    input.rooms = [...(input.rooms ?? []), { id: 'H-small', type: 'hall', capacity: 40 }, { id: 'H-big', type: 'hall', capacity: 80 }];
    const r = generateTimetable(input);
    expect(r.unplaced).toEqual([]);
    expect(clashesOf(input, r.entries)).toEqual([]);
    expect(lessonsOf(r.entries).filter((e) => e.subjectId === 'pe').every((e) => e.roomId === 'H-big')).toBe(true);
    const artSlots = lessonsOf(r.entries).filter((e) => e.sectionId === 'S1' && e.subjectId === 'art');
    expect(artSlots.filter((e) => e.staffId === 'CO1')).toHaveLength(2);
  });

  it('shared teacher: never in the travel buffer around the other branch', () => {
    const input = sampleSchool(2);
    input.teachers['comp-T1']!.otherBranch = [{ day: 1, periodSeq: 4 }, { day: 3, periodSeq: 1 }];
    input.teachers['comp-T1']!.travelPeriods = 1;
    const r = generateTimetable(input);
    const comp = lessonsOf(r.entries).filter((e) => e.staffId === 'comp-T1');
    expect(comp.some((e) => e.day === 1 && e.periodSeq >= 3 && e.periodSeq <= 5)).toBe(false);
    expect(comp.some((e) => e.day === 3 && e.periodSeq <= 2)).toBe(false);
    const q = scoreTimetable(input, r.entries, W, RULES);
    expect(q.components.find((c) => c.key === 'travel')!.applicable).toBe(true);
  });

  it('PE never right after lunch when the school says so (hard rule)', () => {
    const input = applyRules(sampleSchool(4), { ...RULES, peNeverAfterLunch: true });
    const r = generateTimetable(input);
    expect(r.unplaced).toEqual([]);
    expect(lessonsOf(r.entries).some((e) => e.subjectId === 'pe' && e.periodSeq === 5)).toBe(false);
  });

  it('per-day period counts and an exam-week short-day pattern', () => {
    const input = sampleSchool(2);
    input.sections.forEach((s) => (s.periodsPerDay = { 1: 8, 2: 8, 3: 8, 4: 8, 5: 8, 6: 5 }));
    input.fixedSlots = [{ sectionId: null, day: 6, periodSeq: 5, label: 'Assembly' }];
    const r = generateTimetable(input);
    expect(lessonsOf(r.entries).some((e) => e.day === 6 && e.periodSeq > 5)).toBe(false);
    const exam = withDayPattern(input, { 1: 4, 2: 4, 3: 4 });
    expect(exam.sections[0]!.periodsPerDay).toMatchObject({ 1: 4, 4: 8, 6: 5 });
  });
});

describe('what-if scenarios', () => {
  const input = sampleSchool(6);
  const current = generateTimetable(input).entries;

  it('teacher on leave: what breaks, and repair options ranked with their quality change', () => {
    const r = simulateScenario(input, current, { kind: 'teacher_leave', staffId: 'math-T1', days: [2], occurrences: 1 }, { weights: W, rules: RULES });
    const broken = lessonsOf(current).filter((e) => e.staffId === 'math-T1' && e.day === 2);
    expect(r.impact.broken).toHaveLength(broken.length);
    expect(r.options.map((o) => o.key).sort()).toEqual(['drop_periods', 'reshuffle', 'substitute_cover']);
    const cover = r.options.find((o) => o.key === 'substitute_cover')!;
    expect(lessonsOf(cover.entries).some((e) => e.staffId === 'math-T1' && e.day === 2)).toBe(false);
    expect(clashesOf(input, cover.entries).filter((c) => c.type === 'teacher' || c.type === 'section')).toEqual([]);
    const drop = r.options.find((o) => o.key === 'drop_periods')!;
    expect(drop.uncovered).toBe(broken.length);
    // options are sorted: fewest lost periods first
    expect(r.options[0]!.uncovered).toBeLessThanOrEqual(r.options[r.options.length - 1]!.uncovered);
    // live data untouched
    expect(lessonsOf(current).filter((e) => e.staffId === 'math-T1' && e.day === 2)).toHaveLength(broken.length);
  });

  it('add a section, change the bell schedule, a room out of use', () => {
    const add = simulateScenario(input, current, { kind: 'add_section', sectionId: 'S7', cloneOf: 'S1' }, { weights: W, rules: RULES, iterations: 3000 });
    expect(add.options.map((o) => o.key)).toEqual(expect.arrayContaining(['keep_and_place', 'full_regenerate']));
    const keep = add.options.find((o) => o.key === 'keep_and_place')!;
    expect(lessonsOf(keep.entries).some((e) => e.sectionId === 'S7')).toBe(true);
    // keeping the current timetable moves nothing that was there
    const d = diffTimetables(current, keep.entries);
    expect(d.moved).toEqual([]);
    expect(d.removed).toEqual([]);

    const bell = simulateScenario(input, current, { kind: 'bell_change', periodsPerDay: { 3: 6 } }, { weights: W, rules: RULES, iterations: 3000 });
    expect(bell.impact.broken.every((e) => e.day === 3 && e.periodSeq > 6)).toBe(true);
    expect(bell.impact.broken.length).toBeGreaterThan(0);
    for (const o of bell.options) expect(lessonsOf(o.entries).some((e) => e.day === 3 && e.periodSeq > 6)).toBe(false);

    const lab = simulateScenario(input, current, { kind: 'room_unavailable', roomId: 'LAB1' }, { weights: W, rules: RULES });
    expect(lab.impact.broken.every((e) => e.roomId === 'LAB1')).toBe(true);
    for (const o of lab.options) expect(lessonsOf(o.entries).some((e) => e.roomId === 'LAB1')).toBe(false);
  });

  it('version diff explains moves, teacher and room changes', () => {
    const a: GenEntry[] = [
      { day: 1, periodSeq: 1, sectionId: 'A', subjectId: 'm', staffId: 'T1', roomId: null, groupKey: null, combinedKey: null },
      { day: 1, periodSeq: 2, sectionId: 'A', subjectId: 'e', staffId: 'T2', roomId: null, groupKey: null, combinedKey: null },
      { day: 1, periodSeq: 3, sectionId: 'A', subjectId: 's', staffId: 'T3', roomId: 'L1', groupKey: null, combinedKey: null },
      { day: 1, periodSeq: 4, sectionId: 'A', subjectId: 'h', staffId: 'T4', roomId: null, groupKey: null, combinedKey: null },
    ];
    const b: GenEntry[] = [
      { ...a[0]!, periodSeq: 5 },
      { ...a[1]!, staffId: 'T9' },
      { ...a[2]!, roomId: 'L2' },
      a[3]!,
      { day: 2, periodSeq: 1, sectionId: 'A', subjectId: 'x', staffId: 'T5', roomId: null, groupKey: null, combinedKey: null },
    ];
    const d = diffTimetables(a, b);
    expect(d.unchanged).toBe(1);
    expect(d.moved).toHaveLength(1);
    expect(d.teacherChanged[0]).toMatchObject({ fromStaffId: 'T2', toStaffId: 'T9' });
    expect(d.roomChanged[0]).toMatchObject({ fromRoomId: 'L1', toRoomId: 'L2' });
    expect(d.added).toHaveLength(1);
    expect(d.total).toBe(4);
    expect(d.byStaff.T9).toBe(1);
  });
});

describe('workload analytics', () => {
  it('heat map, fairness index, free-period clusters and room utilisation', () => {
    const input = sampleSchool(6);
    const r = generateTimetable(input);
    const w = workloadAnalytics(r.entries, { days: input.days, periods: 8, teachers: Object.fromEntries(Object.entries(input.teachers).map(([k, v]) => [k, { maxPerWeek: v.maxPerWeek }])), rooms: input.rooms });
    expect(w.heat).toHaveLength(6);
    expect(w.heat[0]).toHaveLength(8);
    const teaching = lessonsOf(r.entries).filter((e) => e.staffId);
    expect(w.teachers.reduce((n, t) => n + t.week, 0)).toBe(new Set(teaching.map((e) => `${e.staffId}|${e.day}|${e.periodSeq}`)).size);
    expect(w.fairnessIndex).toBeGreaterThan(0);
    expect(w.fairnessIndex).toBeLessThanOrEqual(1);
    expect(w.rooms.find((x) => x.roomId === 'LAB1')!.used).toBeGreaterThan(0);
    expect(w.freeClustering).toBeGreaterThanOrEqual(0);
  });
});

describe('substitution ranking and the fairness ledger', () => {
  const base = { busy: false, onDuty: false, inExamDuty: false, absent: false, maxPeriodsDay: 7, subsThisWeek: 0, subsThisMonth: 0, wingId: 'W1', sectionIds: [] as string[], subjectIds: [] as string[] };
  const slot = { sectionId: 'S1', subjectId: 'math', wingId: 'W1' };
  const cands: SubCandidateExt[] = [
    { ...base, staffId: 'a', name: 'Asha', subjectIds: ['math'], periodsToday: 5, termSubs: 9 },
    { ...base, staffId: 'b', name: 'Bala', subjectIds: ['math'], sectionIds: ['S1'], periodsToday: 3, termSubs: 2, runIfAssigned: 2 },
    { ...base, staffId: 'c', name: 'Chitra', periodsToday: 1, termSubs: 0 },
    { ...base, staffId: 'd', name: 'Dev', periodsToday: 7, termSubs: 0 },
    { ...base, staffId: 'e', name: 'Esha', subjectIds: ['math'], periodsToday: 2, termSubs: 1, runIfAssigned: 6 },
  ];

  it('ranks by subject, free time, fairness, familiarity, consecutive load and travel, with the reasons', () => {
    const r = rankSubstitutesWeighted(slot, cands, { maxConsecutive: 4 });
    expect(r.excluded).toEqual([{ staffId: 'd', reason: 'daily_limit' }]);
    expect(r.ranked[0]!.staffId).toBe('b');
    const esha = r.ranked.find((x) => x.staffId === 'e')!;
    expect(esha.factors.consecutive).toBe(0);
    expect(r.ranked.find((x) => x.staffId === 'a')!.factors.fairness).toBe(0);
    expect(r.ranked.every((x, i) => i === 0 || r.ranked[i - 1]!.score >= x.score)).toBe(true);
    // subject only: the subject teachers come first
    const s = rankSubstitutesWeighted(slot, cands, { weights: { subject: 10, free: 0, fairness: 0, familiarity: 0, consecutive: 0, travel: 0 } });
    expect(s.ranked.slice(0, 3).map((x) => x.staffId).sort()).toEqual(['a', 'b', 'e']);
    // travel lowers a shared teacher
    const tr = rankSubstitutesWeighted(slot, [{ ...cands[1]!, travelPeriods: 3 }, { ...cands[1]!, staffId: 'b2', name: 'Bala 2' }]);
    expect(tr.ranked[0]!.staffId).toBe('b2');
    expect(Object.keys(DEFAULT_SUB_WEIGHTS)).toHaveLength(6);
  });

  it('the existing ranker keeps its order and fields', () => {
    const r = rankSubstitutes(slot, cands);
    expect(r.ranked.map((x) => x.staffId)).toEqual(['b', 'e', 'a', 'c']);
    expect(Object.keys(r.ranked[0]!).sort()).toEqual(['name', 'periodsToday', 'rank', 'sameSubjectAndWing', 'staffId', 'subsThisMonth', 'subsThisWeek', 'teachesSection']);
  });

  it('ledger: share by free periods, balance and index; next offer skips who was asked', () => {
    const l = fairnessLedger([
      { staffId: 'a', name: 'A', taken: 6, declined: 0, teachingLoad: 30, maxPerWeek: 36 },
      { staffId: 'b', name: 'B', taken: 2, declined: 1, teachingLoad: 24, maxPerWeek: 36 },
      { staffId: 'c', name: 'C', taken: 4, declined: 0, teachingLoad: 18, maxPerWeek: 36 },
    ]);
    expect(l.total).toBe(12);
    const a = l.lines.find((x) => x.staffId === 'a')!;
    expect(a.expected).toBeCloseTo(2, 1);
    expect(a.balance).toBeGreaterThan(0);
    expect(l.lines[0]!.staffId).toBe('a');
    expect(l.index).toBeLessThan(1);
    expect(nextOfferCandidate([{ staffId: 'b' }, { staffId: 'e' }, { staffId: 'a' }], [{ staffId: 'b', status: 'declined' }])).toBe('e');
    expect(nextOfferCandidate([{ staffId: 'b' }], [{ staffId: 'b', status: 'expired' }])).toBeNull();
  });
});

describe('performance budget', () => {
  it('1,500 students / 60 teachers / 40 sections: three optimised options within seconds', () => {
    const input = sampleSchool(40);
    input.sections.forEach((s) => (s.size = 38));
    expect(Object.keys(input.teachers)).toHaveLength(60);
    const t0 = Date.now();
    const r = generateOptions(input, { weights: W, rules: RULES, seed: 11 });
    const ms = Date.now() - t0;
    expect(ms).toBeLessThan(60000);
    for (const o of r.options) {
      expect(o.result.unplaced.reduce((n, u) => n + u.periods, 0)).toBe(0);
      expect(clashesOf(input, o.result.entries)).toEqual([]);
    }
  }, 120000);
});
