/**
 * Shared lookups of the lesson planning specialty: the school's planning policy, class profiles (numbers only),
 * the reflection signal of a section-subject, and the privacy filter for teachers' free-text notes.
 */
import { DEFAULT_PLANNING_POLICY, classProfileSchema, planningPolicySchema, reflectionSignal, type ClassProfile, type PlanningPolicy, type ReflectionRow, type ReflectionSignal } from '@autoed/shared';
import { maybe, q, type Tx } from '../../db';
import { privacyFilter } from '../../designer/config';

export async function policyOf(c: Tx, orgId: string): Promise<PlanningPolicy> {
  const r = await maybe<{ settings: Record<string, unknown> }>(c, `select settings from os.planning_policies where org_id = $1 and key = 'school' and deleted_at is null`, [orgId]);
  if (!r) return DEFAULT_PLANNING_POLICY;
  const parsed = planningPolicySchema.safeParse({ ...r.settings, key: 'school' });
  return parsed.success ? parsed.data : DEFAULT_PLANNING_POLICY;
}

/** Saved profile of the section (subject-specific first), else one from the section's strength and the subject language. */
export async function profileOf(c: Tx, sectionId: string, subjectId: string | null): Promise<{ profile: ClassProfile; saved: boolean }> {
  const r = await maybe<{ profile: Record<string, unknown> }>(
    c,
    `select profile from os.class_profiles where section_id = $1 and (subject_id = $2 or subject_id is null) and deleted_at is null order by subject_id nulls last limit 1`,
    [sectionId, subjectId],
  );
  if (r) {
    const p = classProfileSchema.safeParse(r.profile);
    if (p.success) return { profile: p.data, saved: true };
  }
  const sec = await maybe<{ strength: number | null }>(c, `select strength from core.sections where id = $1`, [sectionId]);
  const lang = subjectId ? (await maybe<{ content_language: string | null }>(c, `select content_language from core.subjects where id = $1`, [subjectId]))?.content_language : null;
  const size = Math.max(1, sec?.strength ?? 35);
  return { profile: classProfileSchema.parse({ size, medium: lang === 'hi' || lang === 'te' ? lang : 'en' }), saved: false };
}

export interface ReflectionDbRow {
  id: string;
  date: string;
  pace: ReflectionRow['pace'];
  minutes_delta: number;
  reteach: string[];
  exit_results: { question: number; pct_correct: number }[];
  understood_pct: number | null;
  what_worked: string | null;
  plan_id: string | null;
  topic_id: string | null;
  topic: string | null;
  chapter_id: string | null;
  chapter: string | null;
  exit_questions: string[] | null;
  staff_id: string;
  period_seq: number | null;
}

export async function reflectionsFor(c: Tx, sectionId: string, subjectId: string, limit = 30): Promise<ReflectionDbRow[]> {
  return q<ReflectionDbRow>(
    c,
    `select r.id, r.date::text, r.pace, r.minutes_delta, r.reteach, r.exit_results, r.understood_pct, r.what_worked, r.plan_id, r.topic_id, r.staff_id, r.period_seq,
            t.name as topic, coalesce(t.parent_topic_id, t.id) as chapter_id, coalesce(pt.name, t.name) as chapter,
            (select array_agg(e->>'question') from jsonb_array_elements(coalesce(lp.content->'exit_ticket', '[]'::jsonb)) e) as exit_questions
       from os.lesson_reflections r left join os.curriculum_topics t on t.id = r.topic_id left join os.curriculum_topics pt on pt.id = t.parent_topic_id
       left join os.lesson_plans lp on lp.id = r.plan_id
      where r.section_id = $1 and r.subject_id = $2 and r.deleted_at is null order by r.date desc, r.period_seq desc nulls last limit $3`,
    [sectionId, subjectId, limit],
  );
}

export function signalOf(rows: ReflectionDbRow[], policy: PlanningPolicy): ReflectionSignal {
  return reflectionSignal(
    rows.map((r) => ({ date: r.date, pace: r.pace, minutes_delta: r.minutes_delta, reteach: r.reteach ?? [], exit_results: r.exit_results ?? [], understood_pct: r.understood_pct, questions: r.exit_questions ?? undefined, topic: r.topic })),
    { lowPct: policy.reflection_low_pct },
  );
}

/** Teachers' notes are class-level: names, phone numbers and e-mails are removed before they are stored or sent to AI. */
export async function cleanText(c: Tx, orgId: string, text: string | null | undefined): Promise<string | null> {
  if (!text || !text.trim()) return null;
  return (await privacyFilter(c, orgId, text.trim())).slice(0, 500);
}

/** The staff member teaches this section-subject: allocation, timetable entry, recent class logs or an annual plan. */
export async function teachesClass(c: Tx, staffId: string, sectionId: string, subjectId: string): Promise<boolean> {
  const r = await maybe(
    c,
    `select 1 where exists (select 1 from core.teacher_allocations where staff_id = $1 and section_id = $2 and subject_id = $3 and deleted_at is null)
        or exists (select 1 from core.timetable_entries e join core.timetable_versions v on v.id = e.version_id and v.status = 'published' where e.staff_id = $1 and e.section_id = $2 and e.subject_id = $3 and e.deleted_at is null)
        or exists (select 1 from os.class_logs where staff_id = $1 and section_id = $2 and subject_id = $3 and deleted_at is null and date > current_date - 60)
        or exists (select 1 from os.annual_plans ap join core.sections se on se.programme_id = ap.programme_id where ap.staff_id = $1 and se.id = $2 and ap.subject_id = $3 and ap.deleted_at is null)`,
    [staffId, sectionId, subjectId],
  );
  return !!r;
}
