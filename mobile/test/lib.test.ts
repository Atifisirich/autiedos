import { describe, expect, it } from 'vitest';
import { makeT } from '@autoed/shared';
import { isIsoDate, localDate } from '../src/lib/dates';
import { errorText } from '../src/lib/errors';
import { leaveBody, reflectionBody } from '../src/lib/forms';
import { buildToday, openOffers, reflectionsDue, type Day, type ReflectPeriod, type ReflectToday } from '../src/lib/today';

const SEC = '11111111-1111-4111-8111-111111111111';
const SUB = '22222222-2222-4222-8222-222222222222';
const PLAN = '33333333-3333-4333-8333-333333333333';
const SUBST = '44444444-4444-4444-8444-444444444444';

const period = (o: Partial<ReflectPeriod> = {}): ReflectPeriod => ({ period_seq: 1, section_id: SEC, subject_id: SUB, section: '6 A', subject: 'Maths', substitution_id: null, date: '2026-12-04', plan_id: PLAN, plan_status: 'approved', topic: 'Fractions', exit_questions: ['Q1', 'Q2'], reflected: false, ...o });

describe('dates', () => {
  it('formats the local calendar day', () => expect(localDate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05'));
  it('checks real dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('4-12-2026')).toBe(false);
  });
});

describe('today', () => {
  const day: Day = {
    date: '2026-12-04', holiday: null, on_leave: false, attendance: null, pending_approvals: 0, unread: 0,
    items: [
      { kind: 'period', start: '08:40', end: '09:20', title: 'Maths · 6 A', meta: { period_seq: 1, section_id: SEC, subject_id: SUB, room: '12' } },
      { kind: 'substitution', start: '09:20', end: '10:00', title: 'Science · 7 B', ref: SUBST, meta: { period_seq: 2, cover_plan_id: null } },
      { kind: 'duty', start: '10:00', end: '10:20', title: 'Gate', ref: 'd1' },
    ],
  };
  const reflect: ReflectToday = { date: '2026-12-04', prompts: [], periods: [period(), period({ period_seq: 2, section_id: '55555555-5555-4555-8555-555555555555', substitution_id: SUBST, plan_id: null, reflected: true })] };

  it('joins plans and reflections to the timetable', () => {
    const rows = buildToday(day, reflect);
    expect(rows[0]).toMatchObject({ sectionId: SEC, planId: PLAN, topic: 'Fractions' });
    expect(rows[1]!.reflect?.substitution_id).toBe(SUBST);
    expect(rows[1]!.sectionId).toBe('55555555-5555-4555-8555-555555555555');
    expect(rows[2]!.reflect).toBeNull();
    expect(new Set(rows.map((r) => r.key)).size).toBe(3);
  });
  it('works without the lesson planner', () => expect(buildToday(day, null)[0]!.planId).toBeNull());
  it('counts reflections due', () => expect(reflectionsDue(reflect)).toBe(1));
  it('keeps only open offers', () => {
    const base = { date: '2026-12-04', period_seq: 3, section_name: '6 A', subject_name: 'Maths', absent_name: 'R' };
    const now = new Date('2026-12-04T08:00:00Z');
    const list = [
      { ...base, id: 'a', status: 'offered', expires_at: '2026-12-04T09:00:00Z' },
      { ...base, id: 'b', status: 'offered', expires_at: '2026-12-04T07:00:00Z' },
      { ...base, id: 'c', status: 'accepted', expires_at: null },
      { ...base, id: 'd', status: 'offered', expires_at: null },
    ];
    expect(openOffers(list, now).map((o) => o.id)).toEqual(['a', 'd']);
  });
});

describe('forms (shared schemas)', () => {
  it('builds a reflection with exit-ticket results', () => {
    const b = reflectionBody(period(), { pace: 'ran_over', minutes: 10, pcts: [50, null], reteach: ' like fractions ', worked: '' }, 'c1');
    expect(b).toMatchObject({ minutes_delta: 10, exit_results: [{ question: 0, pct_correct: 50 }], understood_pct: null, reteach: ['like fractions'], what_worked: null, client_id: 'c1' });
  });
  it('uses "understood" when the plan has no exit ticket', () => {
    const b = reflectionBody(period({ exit_questions: [], plan_id: null }), { pace: 'ran_short', minutes: 5, pcts: [75], reteach: '', worked: 'pairs' }, 'c2');
    expect(b).toMatchObject({ minutes_delta: -5, exit_results: [], understood_pct: 75, what_worked: 'pairs' });
  });
  it('validates leave dates', () => {
    const f = { leave_type_id: SUB, start_date: '2026-12-10', end_date: '', half_day: 'first' as const, reason: '' };
    expect(leaveBody(f)).toEqual({ ok: true, body: expect.objectContaining({ start_date: '2026-12-10', end_date: '2026-12-10', half_day: 'first', reason: null }) });
    expect(leaveBody({ ...f, end_date: '2026-12-12' })).toMatchObject({ ok: true, body: { half_day: 'none' } });
    expect(leaveBody({ ...f, end_date: '2026-12-01' })).toEqual({ ok: false, error: 'staffApp.dateInvalid' });
    expect(leaveBody({ ...f, leave_type_id: 'x' })).toEqual({ ok: false, error: 'error.validation_failed' });
  });
});

describe('errors', () => {
  const t = makeT('en');
  it('maps server codes', () => {
    expect(errorText(t, { status: 401, code: 'invalid_credentials' })).toBe(t('shell.error.invalid_credentials'));
    expect(errorText(t, { status: 403, code: 'forbidden' })).toBe(t('error.forbidden'));
    expect(errorText(t, { status: 500, code: 'zzz' })).toBe(t('error.generic'));
    expect(errorText(t, new TypeError('Network request failed'))).toBe(t('staffApp.network'));
  });
});
