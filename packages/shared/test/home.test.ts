import { describe, expect, it } from 'vitest';
import { cardAllowed, funnel, homeLayout, homePersonas, pacingBySubject, type HomeInput } from '../src/home';

const ranks = (r: Record<string, number>) => (m: string, a: string) => r[`${m}.${a}`] ?? 0;
const input = (r: Record<string, number>, over: Partial<HomeInput> = {}): HomeInput => ({ rank: ranks(r), isTeaching: false, products: ['os'], moduleOn: () => true, ...over });

const PRINCIPAL = { 'staff_attendance.view': 5, 'approvals.approve': 5, 'approvals.view': 5, 'student_attendance.view': 5, 'substitution.view': 5, 'lesson_planner.view': 5, 'syllabus_coverage.view': 5 };
const COORD = { 'lesson_planner.approve': 4, 'lesson_planner.view': 4, 'approvals.view': 1, 'substitution.view': 4 };
const HOD = { 'lesson_planner.approve': 3, 'lesson_planner.view': 3, 'approvals.view': 1 };
const TEACHER = { 'lesson_planner.view': 1, 'approvals.view': 1 };

describe('personas', () => {
  it('follow the dashboard thresholds', () => {
    expect(homePersonas(input(PRINCIPAL))).toEqual(['principal']);
    expect(homePersonas(input({ 'reports.view': 6 }))).toEqual(['principal']); // group management
    expect(homePersonas(input(COORD))).toEqual(['coordinator']);
    expect(homePersonas(input(HOD, { isTeaching: true }))).toEqual(['hod', 'teacher']);
    expect(homePersonas(input(TEACHER, { isTeaching: true }))).toEqual(['teacher']);
    expect(homePersonas(input({}))).toEqual(['staff']);
    // branch-wide attendance alone does not make a principal (an attendance clerk)
    expect(homePersonas(input({ 'staff_attendance.view': 5 }))).toEqual(['staff']);
  });
});

describe('cards', () => {
  it('principal: OS cards only while the org has only the OS', () => {
    const { cards } = homeLayout(input(PRINCIPAL));
    expect(cards).toEqual(['attendance_by_branch', 'substitutions_today', 'approvals', 'plan_alerts']);
  });
  it('fees and admissions appear only with the ERP and CRM products', () => {
    expect(homeLayout(input(PRINCIPAL, { products: ['os', 'erp'] })).cards).toContain('fees_due');
    expect(homeLayout(input(PRINCIPAL, { products: ['os', 'erp'] })).cards).not.toContain('admissions');
    expect(homeLayout(input(PRINCIPAL, { products: ['os', 'crm'] })).cards).toContain('admissions');
    expect(homeLayout(input(PRINCIPAL, { products: ['os', 'crm'] })).cards).not.toContain('fees_due');
  });
  it('OS cards need the OS product and the module flag', () => {
    expect(homeLayout(input(PRINCIPAL, { products: ['crm'] })).cards).toEqual(['admissions']);
    const off = homeLayout(input(PRINCIPAL, { moduleOn: (m) => m !== 'lesson_planner' && m !== 'substitution' })).cards;
    expect(off).not.toContain('plan_alerts');
    expect(off).not.toContain('substitutions_today');
    // attendance needs either attendance module
    expect(homeLayout(input(PRINCIPAL, { moduleOn: (m) => m !== 'staff_attendance' })).cards).toContain('attendance_by_branch');
    expect(homeLayout(input(PRINCIPAL, { moduleOn: (m) => m !== 'staff_attendance' && m !== 'student_attendance' })).cards).not.toContain('attendance_by_branch');
  });
  it('teacher: periods, covers, plan of the day, reflections; marks with the ERP', () => {
    const t = homeLayout(input(TEACHER, { isTeaching: true, products: ['os', 'erp'] })).cards;
    expect(t).toEqual(['my_periods', 'my_substitutions', 'plan_of_day', 'reflections', 'marks_to_enter']);
    expect(t).not.toContain('approvals'); // a teacher's approvals live in My Day, not on the management card
  });
  it('coordinator and HOD: plan reviews and pacing by subject', () => {
    expect(homeLayout(input(COORD)).cards).toEqual(['substitutions_today', 'approvals', 'plan_reviews', 'pacing_by_subject']);
    expect(homeLayout(input(HOD)).cards).toEqual(['approvals', 'plan_reviews', 'pacing_by_subject']);
  });
  it('a persona without the permission does not get the card', () => {
    const personas = homePersonas(input(PRINCIPAL));
    expect(cardAllowed('substitutions_today', input({ ...PRINCIPAL, 'substitution.view': 1 }), personas)).toBe(false);
    expect(cardAllowed('plan_reviews', input(TEACHER), ['coordinator'])).toBe(false);
  });
});

describe('pacing by subject and the funnel', () => {
  it('groups pacing rows, worst subject first', () => {
    const r = pacingBySubject([
      { subject: 'Maths', status: 'on_track', days_behind: 0 },
      { subject: 'Science', status: 'at_risk', days_behind: 4 },
      { subject: 'Science', status: 'critical', days_behind: 9 },
      { subject: 'Maths', status: 'at_risk', days_behind: 2 },
      { subject: 'Hindi', status: 'on_track', days_behind: null },
    ]);
    expect(r.map((x) => x.subject)).toEqual(['Science', 'Maths', 'Hindi']);
    expect(r[0]).toEqual({ subject: 'Science', on_track: 0, at_risk: 1, critical: 1, worst_days_behind: 9 });
  });
  it('funnel shares are of enquiries', () => {
    expect(funnel({ enquiries: 40, contacted: 30, visited: 10, applied: 8, admitted: 4 }).map((s) => s.pct)).toEqual([100, 75, 25, 20, 10]);
    expect(funnel(null).every((s) => s.n === 0 && s.pct === 0)).toBe(true);
  });
});
