/**
 * Request bodies the app sends, checked with the same zod schemas the server validates with (packages/shared), so a
 * bad form is caught on the phone before it goes into the offline outbox.
 */
import { leaveApplySchema, lessonReflectionSchema, type LessonReflectionInput, type ReflectionPace } from '@autoed/shared';
import { isIsoDate } from './dates';
import type { ReflectPeriod } from './today';

export interface ReflectionForm {
  pace: ReflectionPace;
  minutes: number;
  /** % correct per exit-ticket question (index), or for "understood" when the plan has no exit ticket */
  pcts: (number | null)[];
  reteach: string;
  worked: string;
}

export function reflectionBody(p: ReflectPeriod, f: ReflectionForm, clientId: string): LessonReflectionInput {
  const hasExit = p.exit_questions.length > 0;
  return lessonReflectionSchema.parse({
    plan_id: p.plan_id,
    section_id: p.section_id,
    subject_id: p.subject_id,
    date: p.date,
    period_seq: p.period_seq,
    pace: f.pace,
    minutes_delta: f.pace === 'as_planned' ? 0 : f.pace === 'ran_over' ? Math.abs(f.minutes) : -Math.abs(f.minutes),
    reteach: f.reteach.trim() ? [f.reteach.trim().slice(0, 120)] : [],
    exit_results: hasExit ? f.pcts.flatMap((v, question) => (v == null ? [] : [{ question, pct_correct: v }])) : [],
    understood_pct: hasExit ? null : f.pcts[0] ?? null,
    what_worked: f.worked.trim() ? f.worked.trim().slice(0, 300) : null,
    client_id: clientId,
  });
}

export interface LeaveForm {
  leave_type_id: string;
  start_date: string;
  end_date: string;
  half_day: 'none' | 'first' | 'second';
  reason: string;
}

export function leaveBody(f: LeaveForm): { ok: true; body: ReturnType<typeof leaveApplySchema.parse> } | { ok: false; error: string } {
  const start = f.start_date.trim();
  const end = (f.end_date.trim() || start).trim();
  if (!isIsoDate(start) || !isIsoDate(end) || end < start) return { ok: false, error: 'staffApp.dateInvalid' };
  const r = leaveApplySchema.safeParse({ leave_type_id: f.leave_type_id, start_date: start, end_date: end, half_day: start === end ? f.half_day : 'none', reason: f.reason.trim() || null });
  return r.success ? { ok: true, body: r.data } : { ok: false, error: 'error.validation_failed' };
}

export const newClientId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
