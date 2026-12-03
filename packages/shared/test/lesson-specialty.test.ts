import { describe, expect, it } from 'vitest';
import {
  teachingSlots,
  slotDates,
  buildPacingGuide,
  forecastCoverage,
  catchUpOptions,
  curriculumDiff,
  shareByWeight,
  bloomBalance,
  planBloomLevels,
  alignmentCheck,
  planAssessmentItems,
  planQuality,
  validatePlan,
  reflectionSignal,
  applyWarmUp,
  signalForPrompt,
  draftMaterial,
  validateMaterial,
  MATERIAL_KINDS,
  materialSchema,
  groupingSuggestion,
  profileForPrompt,
  classProfileSchema,
  checkCredits,
  creditCost,
  DEFAULT_COSTS,
  DEFAULT_TEMPLATE_SECTIONS,
  planningPolicySchema,
  dailyPlanSchema,
  isoWeekday,
  type DailyPlan,
} from '../src';

// Mon 2026-06-01 .. Sat 2026-06-27: four weeks, Mon-Sat working.
const BASE = { from: '2026-06-01', to: '2026-06-27', workingDays: [1, 2, 3, 4, 5, 6], holidays: [] as string[], exams: [] as { start: string; end: string; name: string }[], periodsByWeekday: { 1: 1, 2: 1, 3: 2, 4: 1, 5: 1 } as Record<number, number> };

describe('teaching calendar', () => {
  it('counts the subject periods per weekday', () => {
    const c = teachingSlots(BASE);
    expect(c.totalPeriods).toBe(24); // 6 periods a week x 4 weeks
    expect(c.slots.every((s) => isoWeekday(s.date) !== 6)).toBe(true); // no Saturday periods for this subject
  });

  it('removes holidays, exam days and the revision buffer before an exam', () => {
    const c = teachingSlots({ ...BASE, holidays: ['2026-06-03'], exams: [{ start: '2026-06-22', end: '2026-06-27', name: 'Unit test 1' }], examBufferDays: 2 });
    expect(c.lost.find((l) => l.date === '2026-06-03')).toMatchObject({ reason: 'holiday', periods: 2 });
    expect(c.lost.filter((l) => l.reason === 'exam').map((l) => l.date)).toEqual(['2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25', '2026-06-26']);
    // the two working days before the exam (Fri 19th, Sat 20th) are revision; Saturday has no period of this subject
    expect(c.lost.filter((l) => l.reason === 'revision').map((l) => l.date)).toEqual(['2026-06-19']);
    expect(c.totalPeriods).toBe(24 - 2 - 6 - 1);
  });

  it('takes periods for events and short days', () => {
    const c = teachingSlots({ ...BASE, events: [{ date: '2026-06-10', periodsLost: 1, name: 'Sports day' }], shortDays: [{ date: '2026-06-17', factor: 0.5 }] });
    expect(c.slots.find((s) => s.date === '2026-06-10')!.periods).toBe(1);
    expect(c.slots.find((s) => s.date === '2026-06-17')!.periods).toBe(1);
    expect(c.lost.map((l) => l.reason).sort()).toEqual(['event', 'short_day']);
    expect(slotDates(c.slots)).toHaveLength(22);
  });
});

describe('pacing guide', () => {
  const chapters = [
    { id: 'c1', name: 'Number systems', periods: 6 },
    { id: 'c2', name: 'Polynomials', periods: 8 },
    { id: 'c3', name: 'Coordinate geometry', periods: 4, optional: true },
  ];
  it('places chapters on real dates with the exam each must precede', () => {
    const cal = teachingSlots({ ...BASE, to: '2026-07-31', exams: [{ start: '2026-07-06', end: '2026-07-11', name: 'Half-yearly' }], examBufferDays: 1 });
    const g = buildPacingGuide(chapters, cal.slots, [{ start: '2026-07-06', end: '2026-07-11', name: 'Half-yearly' }]);
    expect(g.items.map((i) => i.plannedPeriods)).toEqual([6, 8, 4]);
    expect(g.items[0]!.start).toBe('2026-06-01');
    expect(g.items[0]!.examBefore).toBe('Half-yearly');
    expect(g.items[1]!.start! > g.items[0]!.end!).toBe(true);
    expect(g.compressed).toEqual([]);
    expect(g.spare).toBeGreaterThan(0);
  });
  it('compresses by weight when the calendar is short', () => {
    const cal = teachingSlots({ ...BASE, to: '2026-06-13' }); // 12 periods
    const g = buildPacingGuide(chapters, cal.slots);
    expect(g.items.reduce((s, i) => s + i.plannedPeriods, 0)).toBe(12);
    expect(g.compressed.length).toBeGreaterThan(0);
    expect(g.items.every((i) => i.plannedPeriods >= 1)).toBe(true);
  });
  it('shares by weight with a minimum of one', () => {
    expect(shareByWeight([10, 10, 1], 5)).toEqual([2, 2, 1]);
    expect(shareByWeight([1, 1, 1], 7).reduce((s, x) => s + x, 0)).toBe(7);
  });
});

describe('coverage forecast', () => {
  const exams = [{ start: '2026-07-06', end: '2026-07-11', name: 'Half-yearly' }];
  const cal = teachingSlots({ ...BASE, to: '2026-07-31', exams });
  const chapters = Array.from({ length: 6 }, (_, k) => ({ id: `c${k + 1}`, name: `Chapter ${k + 1}`, periods: 4 }));
  const guide = buildPacingGuide(chapters, cal.slots, exams);

  it('is on track when taught matches planned', () => {
    const f = forecastCoverage({ guide, slots: cal.slots, today: '2026-06-13', taughtPeriods: 12, exams });
    expect(f.plannedToDate).toBe(12);
    expect(f.periodsBehind).toBe(0);
    expect(f.status).toBe('on_track');
    expect(f.pace).toBe(1);
  });

  it('works out teaching days behind and the chapter that misses the exam at the current pace', () => {
    const f = forecastCoverage({ guide, slots: cal.slots, today: '2026-06-27', taughtPeriods: 12, recent: { planned: 12, taught: 6 }, exams, policy: { atRiskDays: 3, criticalDays: 8 } });
    expect(f.plannedToDate).toBe(24);
    expect(f.periodsBehind).toBe(12);
    expect(f.teachingDaysBehind).toBe(10); // 12 periods over 10 teaching days (Wednesdays have two)
    expect(f.pace).toBe(0.5);
    expect(f.status).toBe('critical');
    expect(f.firstSlip).toMatchObject({ exam: 'Half-yearly' });
    const slipped = f.chapters.filter((c) => c.missesExam).map((c) => c.id);
    expect(slipped[0]).toBe(f.firstSlip!.id);
    expect(f.chapters.filter((c) => c.done).map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
  });

  it('reports ahead as negative days behind', () => {
    const f = forecastCoverage({ guide, slots: cal.slots, today: '2026-06-06', taughtPeriods: 9, exams });
    expect(f.periodsBehind).toBeLessThan(0);
    expect(f.teachingDaysBehind).toBeLessThan(0);
    expect(f.status).toBe('on_track');
  });
});

describe('catch-up options', () => {
  const remaining = [
    { id: 'a', name: 'Lines and angles', periods: 3 },
    { id: 'b', name: 'Triangles', periods: 3 },
    { id: 'c', name: 'Circles', periods: 10 },
    { id: 'd', name: 'Statistics project', periods: 4, optional: true },
  ];
  it('offers merge, drop optional, homework shift, compress and extra periods with trade-offs', () => {
    const r = catchUpOptions({ remaining, availablePeriods: 14, weeksLeft: 3 });
    expect(r.gap).toBe(6);
    const kinds = r.options.map((o) => o.kind);
    expect(kinds).toEqual(expect.arrayContaining(['merge', 'drop_optional', 'homework_shift', 'compress', 'extra_periods']));
    const drop = r.options.find((o) => o.kind === 'drop_optional')!;
    expect(drop.periodsSaved).toBe(4);
    expect(drop.closesGap).toBe(false);
    const compress = r.options.find((o) => o.kind === 'compress')!;
    expect(compress.closesGap).toBe(true);
    expect(compress.plan.reduce((s, p) => s + p.to, 0)).toBe(14);
    expect(r.options.find((o) => o.kind === 'extra_periods')!.extraPerWeek).toBe(2);
    expect(r.options.every((o) => o.tradeOffs.every((t) => t.key.startsWith('lesson2.tradeoff.')))).toBe(true);
    expect(r.recommended).toBeTruthy();
    expect(r.options.find((o) => o.kind === r.recommended)!.closesGap).toBe(true);
  });
  it('recommends nothing when there is no gap', () => {
    const r = catchUpOptions({ remaining, availablePeriods: 40, weeksLeft: 8 });
    expect(r.gap).toBe(0);
    expect(r.recommended).toBeNull();
    expect(r.options.some((o) => o.kind === 'extra_periods')).toBe(false);
  });
});

describe('curriculum diff', () => {
  it('lists added, removed and changed chapters, topics and outcomes', () => {
    const d = curriculumDiff(
      [{ name: 'Motion', periods: 10, topics: [{ name: 'Speed', outcomes: ['Define speed'] }] }, { name: 'Sound', periods: 8, topics: [] }],
      [{ name: 'Motion', periods: 12, topics: [{ name: 'Speed', outcomes: ['Define speed', 'Plot distance-time graphs'] }, { name: 'Acceleration', outcomes: [] }] }, { name: 'Light', periods: 6, topics: [] }],
    );
    expect(d.added).toEqual(['Light']);
    expect(d.removed).toEqual(['Sound']);
    expect(d.periodsChanged).toEqual([{ name: 'Motion', from: 10, to: 12 }]);
    expect(d.topicsAdded).toEqual([{ chapter: 'Motion', topic: 'Acceleration' }]);
    expect(d.outcomesChanged[0]!.added).toEqual(['Plot distance-time graphs']);
  });
});

const plan = (over: Partial<DailyPlan> = {}): DailyPlan =>
  dailyPlanSchema.parse({
    objectives: [
      { text: 'Write balanced chemical equations', bloom: 'apply', outcome_codes: ['X.1'] },
      { text: 'Classify types of chemical reactions', bloom: 'analyse', outcome_codes: ['X.2'] },
    ],
    flow: [
      { phase: 'opening', minutes: 5, teacher_activity: 'Hook', student_activity: 'Think' },
      { phase: 'teaching', minutes: 15, teacher_activity: 'Model', student_activity: 'Note' },
      { phase: 'guided_practice', minutes: 10, teacher_activity: 'Pairs', student_activity: 'Pairs' },
      { phase: 'closure', minutes: 10, teacher_activity: 'Exit', student_activity: 'Exit' },
    ],
    prior_knowledge: ['Symbols of elements'],
    materials: ['Whiteboard'],
    differentiation: { support: 'Atom-count tables with a worked example', core: 'Balance the standard equations set', extension: 'Balance equations with polyatomic ions' },
    questions: [{ text: 'Why balance equations?', level: 'higher', competency: true }],
    exit_ticket: [{ question: 'Balance H2 + O2 -> H2O (write balanced chemical equations)', answer: '2H2 + O2 -> 2H2O', objectives: [0] }],
    ...over,
  });

describe('quality checks', () => {
  it('measures Bloom balance', () => {
    expect(bloomBalance(['remember', 'remember', 'understand', 'apply']).verdict).toBe('too_low');
    expect(bloomBalance(['apply', 'analyse', 'understand', 'evaluate']).verdict).toBe('balanced');
    expect(bloomBalance(['evaluate', 'create', 'analyse', 'analyse', 'create']).verdict).toBe('too_high');
    expect(bloomBalance([]).verdict).toBe('empty');
    expect(planBloomLevels(plan())).toEqual(['apply', 'analyse', 'analyse']);
  });

  it('checks that every objective is assessed', () => {
    const a = alignmentCheck(plan().objectives, planAssessmentItems(plan()));
    expect(a.assessed).toEqual([0]);
    expect(a.unassessed).toEqual([1]);
    const b = alignmentCheck(plan().objectives, [{ text: 'Classify these chemical reactions as combination or decomposition' }]);
    expect(b.assessed).toEqual([1]);
  });

  it('adds Bloom and alignment issues to the validator only when asked', () => {
    const p = plan({ objectives: [{ text: 'Recall symbols of elements', bloom: 'remember', outcome_codes: ['X.1'] }, { text: 'Recall valencies of common radicals', bloom: 'remember', outcome_codes: ['X.2'] }], questions: [{ text: 'Name three symbols', level: 'lower', competency: false }] });
    const base = { periodMinutes: 40, periodCount: 1, outcomeCodes: ['X.1', 'X.2'], sections: DEFAULT_TEMPLATE_SECTIONS };
    expect(validatePlan(p, base).map((i) => i.code)).toEqual([]);
    const codes = validatePlan(p, { ...base, quality: { bloomHigherMin: 25, requireAlignment: true } }).map((i) => i.code);
    expect(codes).toContain('bloom_imbalance');
    expect(codes).toContain('objective_unassessed');
  });

  it('scores a plan on the four-criterion rubric', () => {
    const good = planQuality(plan({ exit_ticket: [{ question: 'Balance H2 + O2', answer: '2H2 + O2 -> 2H2O', objectives: [0] }, { question: 'Classify: Zn + CuSO4', answer: 'Displacement', objectives: [1] }] }), { totalMinutes: 40 });
    expect(good.scores.timing).toBe(4);
    expect(good.scores.alignment).toBe(4);
    expect(good.total).toBeGreaterThan(80);
    const bad = planQuality(plan({ exit_ticket: [], differentiation: { support: 'x', core: 'x', extension: 'x' } }), { totalMinutes: 45 });
    expect(bad.total).toBeLessThan(good.total);
    expect(bad.notes).toEqual(expect.arrayContaining(['lesson2.qnote.timing', 'lesson2.qnote.noExit', 'lesson2.qnote.thinTiers']));
  });
});

describe('reflection signal and warm-up', () => {
  const rows = [
    { date: '2026-06-02', pace: 'ran_over' as const, minutes_delta: 6, reteach: ['balancing with brackets'], exit_results: [{ question: 0, pct_correct: 40 }, { question: 1, pct_correct: 85 }], understood_pct: null, questions: ['Balance Fe + O2', 'Name the reaction'], topic: 'Balancing equations' },
    { date: '2026-05-30', pace: 'as_planned' as const, minutes_delta: 0, reteach: [], exit_results: [{ question: 0, pct_correct: 70 }], understood_pct: null },
  ];
  it('turns class-level reflections into a reteach signal', () => {
    const s = reflectionSignal(rows, { lowPct: 60 });
    expect(s.warmUp).toBe('reteach');
    expect(s.weak).toEqual([{ question: 'Balance Fe + O2', pct: 40 }]);
    expect(s.reteach).toEqual(['balancing with brackets']);
    expect(s.avgCorrect).toBe(65);
    expect(s.minutesDrift).toBe(3);
    expect(s.lastTopic).toBe('Balancing equations');
    expect(signalForPrompt(s)).toContain('only 40% correct');
  });
  it('asks for retrieval practice when the class did well, nothing without reflections', () => {
    expect(reflectionSignal([{ ...rows[1]!, exit_results: [{ question: 0, pct_correct: 90 }] }]).warmUp).toBe('retrieval');
    expect(reflectionSignal([]).warmUp).toBe('none');
  });
  it('opens the next plan with the warm-up and keeps the timing exact', () => {
    const s = reflectionSignal(rows);
    const p = applyWarmUp(plan(), s, 40);
    expect(p.flow.reduce((x, f) => x + f.minutes, 0)).toBe(40);
    expect(p.flow[0]!.phase).toBe('opening');
    expect(p.flow[0]!.teacher_activity).toContain('Balance Fe + O2');
    expect(p.warm_up?.kind).toBe('reteach');
    expect(applyWarmUp(plan(), reflectionSignal([]), 40)).toEqual(plan());
    expect(applyWarmUp(plan(), s, 40, 'hi').flow[0]!.teacher_activity).toContain('पुनः शिक्षण');
  });
});

describe('materials', () => {
  it('drafts every kind tied to the objectives and passes its own checks', () => {
    const p = plan();
    for (const kind of MATERIAL_KINDS) {
      const m = materialSchema.parse(draftMaterial(kind, p, { topic: 'Chemical equations', board: 'CBSE' }));
      expect(validateMaterial(kind, m, p.objectives.length), kind).toEqual([]);
      expect(m.items.every((i) => i.objective < p.objectives.length)).toBe(true);
    }
    const ws = draftMaterial('worksheet', p, { topic: 'Chemical equations' });
    expect(new Set(ws.items.map((i) => i.tier))).toEqual(new Set(['support', 'core', 'extension']));
    expect(alignmentCheck(p.objectives, ws.items).unassessed).toEqual([]);
  });
  it('catches broken materials', () => {
    const m = materialSchema.parse({ title: 'Q', items: [{ text: 'Pick', answer: 'Z', objective: 5, bloom: 'apply', type: 'mcq', options: ['A', 'B'] }] });
    expect(validateMaterial('quiz', m, 2)).toEqual(expect.arrayContaining(['unknown_objective', 'mcq_answer_not_in_options']));
    expect(validateMaterial('worksheet', m, 6)).toContain('worksheet_not_tiered');
  });
});

describe('class profile', () => {
  it('suggests support / core / extension groups from counts only', () => {
    const p = classProfileSchema.parse({ size: 40, below: 10, at: 22, above: 8, eal: 5, sen: 2, medium: 'en', notes_language: 'te' });
    const g = groupingSuggestion(p);
    expect(g.map((x) => x.size)).toEqual([10, 22, 8]);
    expect(g.reduce((s, x) => s + x.size, 0)).toBe(40);
    const text = profileForPrompt(p);
    expect(text).toContain('40 students');
    expect(text).toContain('Telugu');
    expect(groupingSuggestion(classProfileSchema.parse({ size: 30 })).map((x) => x.size)).toEqual([8, 14, 8]);
  });
});

describe('credits and policy', () => {
  it('prices the new actions and applies a fair-use limit to lesson materials', () => {
    expect(creditCost('lesson_material', DEFAULT_COSTS)).toBe(0.5);
    expect(checkCredits('lesson_material', { granted: 100, used: 0, usesToday: 40 }, DEFAULT_COSTS)).toMatchObject({ allowed: false, reason: 'fair_use' });
    expect(checkCredits('lesson_material', { granted: 100, used: 0, usesToday: 3 }, DEFAULT_COSTS).allowed).toBe(true);
    expect(checkCredits('daily_plan', { granted: 100, used: 0, usesToday: 500 }, DEFAULT_COSTS).allowed).toBe(true);
  });
  it('fills planning policy defaults', () => {
    const p = planningPolicySchema.parse({});
    expect(p).toMatchObject({ key: 'school', at_risk_days: 3, critical_days: 8, review_sla_hours: 24, bloom_higher_min: 25 });
  });
});
