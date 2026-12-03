/**
 * Timetable and substitution settings (os.timetable_settings): the shared schema of the settings screen, the API and the
 * designer block os.timetable_rules. Subjects are named by code or name (resolved per school on the server), never by id,
 * so the AI designer can set "PE never after lunch" without seeing any ids.
 */
import { z } from 'zod';
import { SUB_FACTORS } from '../rules/rankSubstitutes';
import { QUALITY_KEYS } from './quality';

const weight = z.number().min(0).max(10);
export const qualityWeightsSchema = z.object(Object.fromEntries(QUALITY_KEYS.map((k) => [k, weight.optional()])) as Record<(typeof QUALITY_KEYS)[number], z.ZodOptional<typeof weight>>);

export const dayPatternSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/).max(40),
  name: z.string().trim().min(2).max(60),
  /** weekday (1-7) -> teaching periods that day (0 = no school) */
  periods: z.record(z.string().regex(/^[1-7]$/), z.number().int().min(0).max(14)),
});

export const timetableRulesSchema = z.object({
  core_before: z.number().int().min(1).max(12).optional(),
  lunch_after: z.number().int().min(1).max(12).nullable().optional(),
  pe_subjects: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  heavy_subjects: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  pe_never_after_lunch: z.boolean().optional(),
  max_consecutive: z.number().int().min(1).max(10).optional(),
  travel_periods: z.number().int().min(0).max(4).optional(),
  lab_room_types: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  day_patterns: z.array(dayPatternSchema).max(10).optional(),
});

export const substitutionSettingsSchema = z.object({
  /** confirm: coordinator taps; auto: top candidate assigned; offer: top candidate is asked and a decline goes to the next */
  mode: z.enum(['confirm', 'auto', 'offer']).optional(),
  /** weighted (default) or the PRD 5.4 priority order */
  ranking: z.enum(['weighted', 'priority']).optional(),
  weights: z.object(Object.fromEntries(SUB_FACTORS.map((k) => [k, weight.optional()])) as Record<(typeof SUB_FACTORS)[number], z.ZodOptional<typeof weight>>).optional(),
  /** minutes a teacher has to answer an offer before it goes to the next candidate */
  offer_minutes: z.number().int().min(2).max(240).optional(),
  auto_escalate: z.boolean().optional(),
});

export const timetableSettingsSchema = z.object({
  /** school = every branch; branch = the active branch only (overrides the school) */
  scope: z.enum(['school', 'branch']).default('school'),
  preset: z.enum(['cbse', 'cambridge', 'custom']).default('cbse'),
  weights: qualityWeightsSchema.default({}),
  rules: timetableRulesSchema.default({}),
  substitution: substitutionSettingsSchema.default({}),
});
export type TimetableSettingsInput = z.infer<typeof timetableSettingsSchema>;

export const optionsGenerateSchema = z.object({ name: z.string().trim().min(1).max(80), keep_locked_from_version_id: z.string().uuid().optional().nullable() });

export const whatIfSchema = z.object({
  version_id: z.string().uuid().optional().nullable(),
  kind: z.enum(['teacher_leave', 'add_section', 'bell_change', 'room_unavailable']),
  params: z.object({
    staff_id: z.string().uuid().optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    clone_of: z.string().uuid().optional(),
    size: z.number().int().min(1).max(200).optional().nullable(),
    periods_per_day: z.record(z.string().regex(/^[1-7]$/), z.number().int().min(0).max(14)).optional(),
    pattern_key: z.string().max(40).optional(),
    room_id: z.string().uuid().optional(),
    day: z.number().int().min(1).max(7).optional().nullable(),
    period_seq: z.number().int().min(1).max(20).optional().nullable(),
  }),
  name: z.string().trim().max(100).optional(),
  save: z.boolean().default(false),
  /** make a draft version from one repair option (live data is still not changed) */
  create_draft: z.enum(['substitute_cover', 'reshuffle', 'drop_periods', 'keep_and_place', 'full_regenerate', 'swap_room', 'move_lessons']).optional(),
});

export const offerSendSchema = z.object({ substitution_id: z.string().uuid(), staff_id: z.string().uuid().optional().nullable() });
export const offerRespondSchema = z.object({ accept: z.boolean(), reason: z.string().trim().max(300).optional() });

export const blockSaveSchema = z.object({
  id: z.string().uuid().optional(),
  key: z.string().regex(/^[a-z0-9][a-z0-9_]*$/).max(40),
  name: z.string().trim().min(2).max(80),
  kind: z.enum(['elective', 'set']).default('elective'),
  section_ids: z.array(z.string().uuid()).min(1).max(20),
  periods_per_week: z.number().int().min(1).max(20),
  double_periods: z.number().int().min(0).max(10).default(0),
  lessons: z.array(z.object({ subject_id: z.string().uuid(), teacher: z.string().uuid(), room_type: z.string().max(40).optional().nullable(), students: z.number().int().min(1).max(200).optional().nullable() })).min(1).max(12),
  active: z.boolean().default(true),
});
