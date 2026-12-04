/**
 * Substitute-ready (lesson planning specialty). The substitution service (services/timetable.ts, not changed here)
 * already sets os.substitutions.cover_plan_id to the period's own plan or to the one from planning.coverPlan when it
 * assigns a substitute, and notifies the substitute. This module:
 *  - builds that cover plan as a structured COVER LESSON from the unit the class is in (coverLessonPlan, called by
 *    planning.coverPlan) when the period has no plan;
 *  - gives the covering teacher a phone-friendly view of the period: plan, materials, the class's recent topics, through
 *    the substitution record (they cannot read the absent teacher's plans otherwise);
 *  - records the one-tap "lesson delivered" note, logs the class for coverage and tells the original teacher.
 */
import { addDays } from '@autoed/shared';
import { z } from 'zod';
import { ForbiddenError, NotFoundError, insert, maybe, q, update, type Tx } from '../../db';
import { localToday, needModule, rank, run, type Ctx } from '../../core';
import { notify } from '../../notify';
import { generate } from '../ai';
import { topicContext } from '../planning';
import { cleanText } from './context';
import { COVER_JSON_SCHEMA, coverPrompt, coverSystem } from './prompts';

const coverZod = z.object({ title: z.string(), summary: z.string(), steps: z.array(z.object({ minutes: z.number().int().min(1), do: z.string() })).min(1), questions: z.array(z.object({ question: z.string(), answer: z.string() })), materials: z.array(z.string()), if_time: z.string() });
export type CoverLesson = z.infer<typeof coverZod>;

/**
 * Cover lesson for a substitution period without a plan: revision of what the class studied in the current unit
 * (class logs, else the pacing guide's current chapter). System context (inside the substitution assignment);
 * charged to the school as `cover_lesson`. Returns the new plan id, or null when AI is unavailable / out of credits.
 */
export async function coverLessonPlan(c: Tx, input: { orgId: string; branchId: string; sectionId: string; subjectId: string | null; date: string; substituteId: string }): Promise<string | null> {
  if (!input.subjectId) return null;
  const subj = await maybe<{ name: string; content_language: string | null }>(c, `select name, content_language from core.subjects where id = $1`, [input.subjectId]);
  if (!subj) return null;
  const recent = await q<{ topic_id: string | null; name: string | null; chapter_id: string | null }>(
    c,
    `select l.topic_id, t.name, coalesce(t.parent_topic_id, t.id) as chapter_id from os.class_logs l left join os.curriculum_topics t on t.id = l.topic_id
      where l.section_id = $1 and l.subject_id = $2 and l.topic_id is not null and l.deleted_at is null order by l.date desc, l.period_seq desc limit 6`,
    [input.sectionId, input.subjectId],
  );
  let chapterId = recent[0]?.chapter_id ?? null;
  if (!chapterId) {
    const g = await maybe<{ forecast: { chapters?: { id: string; done: boolean }[] } | null }>(c, `select forecast from os.pacing_guides where section_id = $1 and subject_id = $2 and deleted_at is null limit 1`, [input.sectionId, input.subjectId]);
    chapterId = g?.forecast?.chapters?.find((x) => !x.done)?.id ?? null;
  }
  const tc = chapterId ? await topicContext(c, chapterId).catch(() => null) : null;
  const topics = [...new Set(recent.map((r) => r.name).filter((x): x is string => !!x))].slice(0, 4);
  const minutes = await periodMinutes(c, input.branchId);
  const language = subj.content_language === 'hi' || subj.content_language === 'te' ? subj.content_language : 'en';
  await c.query('savepoint cover_lesson');
  try {
    const gen = await generate<CoverLesson>(c, {
      orgId: input.orgId,
      branchId: input.branchId,
      staffId: null,
      action: 'cover_lesson',
      tier: 'fast',
      system: coverSystem(language),
      prompt: coverPrompt({ subject: subj.name, stage: tc?.stage ?? '', chapter: tc?.chapter ?? null, topics, minutes }),
      jsonSchema: COVER_JSON_SCHEMA,
      zod: coverZod,
      mockContext: { subject: subj.name, chapter: tc?.chapter ?? null, topics, minutes, language },
      repair: (o) => {
        const sum = o.steps.reduce((s, x) => s + x.minutes, 0);
        if (sum === minutes || !o.steps.length) return o;
        const steps = o.steps.map((x) => ({ ...x }));
        steps[steps.length - 1]!.minutes = Math.max(1, steps[steps.length - 1]!.minutes + minutes - sum);
        return { ...o, steps };
      },
      validate: (o) => (o.steps.reduce((s, x) => s + x.minutes, 0) === minutes ? [] : ['timing_mismatch']),
      linked: { type: 'substitution' },
      logInput: { subject: subj.name, chapter: tc?.chapter ?? null, topics: topics.length, minutes, kind: 'cover_lesson' },
    });
    const o = gen.output;
    // `cover` keeps the older companion shape so every existing view can still show it
    const content = { cover_lesson: o, cover: { title: o.title, instructions: o.summary, items: o.questions } };
    const plan = await insert<{ id: string }>(c, 'os.lesson_plans', { org_id: input.orgId, branch_id: input.branchId, level: 'cover', staff_id: input.substituteId, section_id: input.sectionId, section_ids: [input.sectionId], subject_id: input.subjectId, topic_id: chapterId, plan_date: input.date, period_minutes: minutes, content, status: 'approved', confirmed_by_teacher: true, ai_generation_id: gen.generationId, language });
    await c.query('release savepoint cover_lesson');
    return plan.id;
  } catch {
    // out of credits, AI unavailable or a refused write: the substitute still gets the period (older fallback runs)
    await c.query('rollback to savepoint cover_lesson');
    return null;
  }
}

async function periodMinutes(c: Tx, branchId: string): Promise<number> {
  const p = await maybe<{ m: number }>(c, `select round(avg(extract(epoch from (p.ends_at - p.starts_at)) / 60))::int as m from core.periods p join core.bell_schedules bs on bs.id = p.bell_schedule_id where bs.branch_id = $1 and bs.active and p.kind = 'period' and p.deleted_at is null`, [branchId]);
  return p?.m && p.m >= 20 && p.m <= 120 ? p.m : 40;
}

interface SubRow {
  id: string;
  org_id: string;
  branch_id: string;
  date: string;
  period_seq: number;
  section_id: string;
  subject_id: string | null;
  absent_staff_id: string;
  substitute_staff_id: string | null;
  cover_plan_id: string | null;
  status: string;
  section: string;
  subject: string | null;
  absent_name: string;
}

async function loadSub(c: Tx, ctx: Ctx, id: string): Promise<SubRow> {
  const s = await maybe<SubRow>(
    c,
    `select su.id, su.org_id, su.branch_id, su.date::text, su.period_seq, su.section_id, su.subject_id, su.absent_staff_id, su.substitute_staff_id, su.cover_plan_id, su.status,
            cl.name || ' ' || se.name as section, sb.name as subject, a.full_name as absent_name
       from os.substitutions su join core.sections se on se.id = su.section_id join core.programmes cl on cl.id = se.programme_id left join core.subjects sb on sb.id = su.subject_id join core.staff a on a.id = su.absent_staff_id
      where su.id = $1 and su.deleted_at is null`,
    [id],
  );
  if (!s) throw new NotFoundError();
  if (s.substitute_staff_id !== ctx.staffId && rank(ctx, 'substitution', 'view') < 3) throw new ForbiddenError('not_your_cover');
  return s;
}

/** Phone view of one cover period: the plan (or cover lesson), its materials, recent topics and the hand-off state. */
export async function coverView(ctx: Ctx, substitutionId: string) {
  needModule(ctx, 'substitution');
  return run(ctx, async (c, sys) => {
    const s = await loadSub(c, ctx, substitutionId);
    let planId = s.cover_plan_id;
    if (!planId && s.status === 'assigned' && s.substitute_staff_id) {
      planId = await sys(() => coverLessonPlan(c, { orgId: s.org_id, branchId: s.branch_id, sectionId: s.section_id, subjectId: s.subject_id, date: s.date, substituteId: s.substitute_staff_id! }));
      if (planId) await sys(() => c.query(`update os.substitutions set cover_plan_id = $2 where id = $1`, [s.id, planId]));
    }
    const plan = planId
      ? await sys(() =>
          maybe<{ id: string; level: string; content: Record<string, unknown>; period_minutes: number; period_count: number; topic: string | null; chapter: string | null; staff_id: string; language: string }>(
            c,
            `select lp.id, lp.level, lp.content, lp.period_minutes, lp.period_count, lp.staff_id, lp.language, t.name as topic, coalesce(pt.name, t.name) as chapter from os.lesson_plans lp left join os.curriculum_topics t on t.id = lp.topic_id left join os.curriculum_topics pt on pt.id = t.parent_topic_id where lp.id = $1`,
            [planId],
          ),
        )
      : null;
    const materials = planId ? await sys(() => q(c, `select kind, content from os.plan_materials where plan_id = $1 and deleted_at is null order by kind`, [planId])) : [];
    const recent = s.subject_id ? await sys(() => q(c, `select l.date::text, coalesce(t.name, l.topic_text) as topic from os.class_logs l left join os.curriculum_topics t on t.id = l.topic_id where l.section_id = $1 and l.subject_id = $2 and l.date < $3 and l.deleted_at is null order by l.date desc, l.period_seq desc limit 3`, [s.section_id, s.subject_id, s.date])) : [];
    const bell = await maybe<{ starts_at: string; ends_at: string }>(c, `select p.starts_at::text, p.ends_at::text from core.periods p join core.bell_schedules bs on bs.id = p.bell_schedule_id where bs.branch_id = $1 and bs.active and p.teaching_index = $2 and p.deleted_at is null order by bs.wing_id nulls last limit 1`, [s.branch_id, s.period_seq]);
    let handoff = await sys(() => maybe<{ id: string; opened_at: string | null; delivered: boolean | null; note: string | null; delivered_at: string | null; covered_until: string | null }>(c, `select * from os.cover_handoffs where substitution_id = $1`, [s.id]));
    if (s.substitute_staff_id === ctx.staffId) {
      handoff = handoff
        ? handoff.opened_at
          ? handoff
          : await sys(() => update(c, 'os.cover_handoffs', handoff!.id, { opened_at: new Date().toISOString() }))
        : await sys(() => insert(c, 'os.cover_handoffs', { org_id: s.org_id, branch_id: s.branch_id, substitution_id: s.id, plan_id: planId, absent_staff_id: s.absent_staff_id, substitute_staff_id: s.substitute_staff_id, opened_at: new Date().toISOString() }, { onConflict: '(substitution_id) do update set opened_at = coalesce(os.cover_handoffs.opened_at, excluded.opened_at)' }));
    }
    return {
      substitution: { id: s.id, date: s.date, period_seq: s.period_seq, section: s.section, subject: s.subject, absent_name: s.absent_name, status: s.status, starts_at: bell?.starts_at?.slice(0, 5) ?? null, ends_at: bell?.ends_at?.slice(0, 5) ?? null },
      plan: plan ? { id: plan.id, kind: plan.level === 'cover' ? 'cover_lesson' : 'teacher_plan', topic: plan.topic, chapter: plan.chapter, minutes: plan.period_minutes * plan.period_count, content: plan.content, language: plan.language } : null,
      materials,
      recent_topics: recent,
      handoff,
      can_mark: s.substitute_staff_id === ctx.staffId && s.status === 'assigned',
    };
  });
}

/** One tap after the period: delivered (or not) with a short note; logs the class and tells the original teacher. */
export async function coverDelivered(ctx: Ctx, substitutionId: string, input: { delivered: boolean; note?: string; covered_until?: string }) {
  needModule(ctx, 'substitution');
  return run(ctx, async (c, sys) => {
    const s = await loadSub(c, ctx, substitutionId);
    if (s.substitute_staff_id !== ctx.staffId) throw new ForbiddenError('not_your_cover');
    const note = await sys(() => cleanText(c, ctx.orgId, input.note));
    const covered = await sys(() => cleanText(c, ctx.orgId, input.covered_until));
    const now = new Date().toISOString();
    const ex = await sys(() => maybe<{ id: string }>(c, `select id from os.cover_handoffs where substitution_id = $1`, [s.id]));
    const row = { delivered: input.delivered, note, covered_until: covered, delivered_at: now, plan_id: s.cover_plan_id };
    if (ex) await sys(() => update(c, 'os.cover_handoffs', ex.id, row));
    else await sys(() => insert(c, 'os.cover_handoffs', { org_id: s.org_id, branch_id: s.branch_id, substitution_id: s.id, absent_staff_id: s.absent_staff_id, substitute_staff_id: s.substitute_staff_id, opened_at: now, ...row }));
    if (input.delivered && s.subject_id) {
      const plan = s.cover_plan_id ? await sys(() => maybe<{ topic_id: string | null; level: string }>(c, `select topic_id, level from os.lesson_plans where id = $1`, [s.cover_plan_id])) : null;
      // the absent teacher's own plan counts as taught; a cover lesson is revision (logged, not as taught-as-planned)
      await sys(() =>
        c.query(
          `insert into os.class_logs (org_id, branch_id, section_id, subject_id, staff_id, date, period_seq, topic_id, lesson_plan_id, taught_as_planned, topic_text, remarks)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (section_id, date, period_seq) do nothing`,
          [s.org_id, s.branch_id, s.section_id, s.subject_id, ctx.staffId, s.date, s.period_seq, plan?.topic_id ?? null, s.cover_plan_id, plan?.level === 'daily', covered ?? ctx.t('lesson2.cover.title'), note],
        ),
      );
    }
    await notify(c, {
      orgId: s.org_id,
      branchId: s.branch_id,
      staffIds: [s.absent_staff_id],
      event: 'plan.review',
      titleKey: input.delivered ? 'notif.lesson2.coverDelivered' : 'notif.lesson2.coverNotDelivered',
      vars: { who: ctx.staff.full_name, section: s.section, period: s.period_seq, date: s.date },
      link: `/os/lesson-plans/cover/${s.id}`,
      dedupeKey: `cover:${s.id}:${input.delivered ? 'y' : 'n'}`,
    });
    return { ok: true, delivered: input.delivered };
  });
}

/** My covers (this week and next): for My Day and the phone list. */
export async function myCovers(ctx: Ctx) {
  needModule(ctx, 'substitution');
  return run(ctx, async (c, sys) => {
    const today = localToday(ctx);
    const rows = await q<{ id: string; date: string; period_seq: number; section: string; subject: string | null; cover_plan_id: string | null }>(
      c,
      `select su.id, su.date::text, su.period_seq, cl.name || ' ' || se.name as section, sb.name as subject, su.cover_plan_id from os.substitutions su join core.sections se on se.id = su.section_id
         join core.programmes cl on cl.id = se.programme_id left join core.subjects sb on sb.id = su.subject_id
        where su.substitute_staff_id = $1 and su.status = 'assigned' and su.date between $2 and $3 and su.deleted_at is null order by su.date, su.period_seq`,
      [ctx.staffId, addDays(today, -7), addDays(today, 14)],
    );
    const hand = rows.length ? await sys(() => q<{ substitution_id: string; delivered: boolean | null; opened_at: string | null }>(c, `select substitution_id, delivered, opened_at from os.cover_handoffs where substitution_id = any($1)`, [rows.map((r) => r.id)])) : [];
    return rows.map((r) => ({ ...r, handoff: hand.find((h) => h.substitution_id === r.id) ?? null }));
  });
}
