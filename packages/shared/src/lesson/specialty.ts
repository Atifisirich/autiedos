/**
 * Request schemas and the school's planning policy for the lesson planning specialty (shared by the API, the web app
 * and the designer block `os.planning_policy`).
 */
import { z } from 'zod';
import { MATERIAL_KINDS, classProfileSchema } from './materials';
import { QUALITY_CRITERIA } from './quality';

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Planning policy (one per school, key 'school'): pacing thresholds, review SLA, quality weights, reflection prompts. */
export const planningPolicySchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/).max(60).default('school'),
  /** Teaching days behind before a class is "at risk" / "critical". */
  at_risk_days: z.number().int().min(1).max(60).default(3),
  critical_days: z.number().int().min(1).max(120).default(8),
  /** Working days before each exam kept for revision (no new chapters planned). */
  exam_buffer_days: z.number().int().min(0).max(15).default(2),
  /** Periods an event day takes from each subject (0 = events do not change pacing). */
  event_periods_lost: z.number().int().min(0).max(10).default(1),
  /** Calendar layers that count as events eating periods (an event titled "half day" / "short day" halves the day instead). */
  event_layers: z.array(z.enum(['event', 'ptm', 'activity', 'training', 'staff_meeting'])).default(['event', 'activity']),
  /** Hours a reviewer has before an SLA reminder (and again at twice the time, to the next level). */
  review_sla_hours: z.number().int().min(1).max(336).default(24),
  /** Minimum share of higher-order (analyse / evaluate / create) items in a plan, percent. */
  bloom_higher_min: z.number().int().min(0).max(100).default(25),
  /** Exit-ticket % correct below which a question is "weak" and the next plan opens with a reteach. */
  reflection_low_pct: z.number().int().min(1).max(100).default(60),
  /** Extra reflection prompts shown to teachers after class (short questions). */
  reflection_prompts: z.array(z.string().trim().min(3).max(120)).max(5).default([]),
  /** Plan-quality rubric weights (alignment, timing, differentiation, assessment), relative. */
  quality_weights: z.object(Object.fromEntries(QUALITY_CRITERIA.map((c) => [c, z.number().int().min(0).max(100)])) as Record<(typeof QUALITY_CRITERIA)[number], z.ZodNumber>).default({ alignment: 30, timing: 20, differentiation: 25, assessment: 25 }),
  /** Alerts on a slip go to these roles (besides the teacher). */
  alert_roles: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).max(5).default(['hod', 'academic_coordinator']),
});
export type PlanningPolicy = z.infer<typeof planningPolicySchema>;
export const DEFAULT_PLANNING_POLICY: PlanningPolicy = planningPolicySchema.parse({});

export const pacingBuildSchema = z.object({ section_id: uuid, subject_id: uuid, curriculum_subject_id: uuid.optional(), optional_chapter_ids: z.array(uuid).max(50).default([]) });
export const catchUpRequestSchema = z.object({ section_id: uuid, subject_id: uuid, deadline: z.enum(['next_exam', 'year_end']).default('next_exam'), choose: z.enum(['compress', 'merge', 'drop_optional', 'homework_shift', 'extra_periods']).optional(), narrate: z.boolean().default(false) });
export const materialRequestSchema = z.object({ kind: z.enum(MATERIAL_KINDS), link_to_bank: z.boolean().default(true) });
export const classProfileSaveSchema = classProfileSchema.extend({ section_id: uuid, subject_id: uuid.nullable().optional() });
export const planV2RequestSchema = z.object({
  section_ids: z.array(uuid).min(1),
  subject_id: uuid,
  topic_id: uuid,
  plan_date: isoDate,
  period_count: z.number().int().min(1).max(4),
  period_minutes: z.number().int().min(20).max(120),
  teaching_model: z.string().default('5E'),
  resources: z.array(z.string()).default([]),
  notes: z.string().max(2000).optional(),
  language: z.enum(['en', 'hi', 'te']).optional(),
  /** Use the saved class profile of the section (default) or this one. */
  class_profile: classProfileSchema.optional(),
  use_reflections: z.boolean().default(true),
});
export const planCommentSchema = z.object({ section_key: z.string().min(1).max(40), body: z.string().trim().min(1).max(2000), parent_id: uuid.nullable().optional() });
export const qualityScoreSaveSchema = z.object({ alignment: z.number().int().min(0).max(4), timing: z.number().int().min(0).max(4), differentiation: z.number().int().min(0).max(4), assessment: z.number().int().min(0).max(4), note: z.string().max(1000).optional() });
export const bankFeedbackSchema = z.object({ rating: z.number().int().min(1).max(5), what_worked: z.string().trim().max(500).optional() });
export const coverDeliveredSchema = z.object({ delivered: z.boolean().default(true), note: z.string().trim().max(500).optional(), covered_until: z.string().max(200).optional() });
export const copyForwardSchema = z.object({ plan_ids: z.array(uuid).min(1).max(100), target_board_id: uuid.optional(), plan_date: isoDate.optional() });
