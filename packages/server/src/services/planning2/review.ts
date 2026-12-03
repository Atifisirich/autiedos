/**
 * Review and plan bank, specialty level: coordinator inline comments per plan section (threads, resolve), the
 * plan-quality rubric (alignment, timing, differentiation, assessment), review SLA reminders, plan-bank ratings and
 * "what worked" notes, sharing across branches, year-rollover copy-forward with a diff of curriculum changes, the
 * coordinator dashboard, and the school's planning policy (also a designer block).
 */
import { DEFAULT_PLANNING_POLICY, addDays, curriculumDiff, planningPolicySchema, weightedQuality, type DiffChapter, type PlanningPolicy } from '@autoed/shared';
import { ForbiddenError, NotFoundError, ValidationError, insert, maybe, one, q, update, type Tx } from '../../db';
import { localToday, need, needModule, rank, run, staffWithRole, type Ctx } from '../../core';
import { notify } from '../../notify';
import { isReviewer, reviewSteps, reviewersFor, type PlanRow } from '../planning';
import { cleanText, policyOf } from './context';

async function planRow(c: Tx, id: string): Promise<PlanRow & { submitted_at: string | null; share_with_group: boolean }> {
  const p = await maybe<PlanRow & { submitted_at: string | null; share_with_group: boolean }>(c, `select * from os.lesson_plans where id = $1 and deleted_at is null`, [id]);
  if (!p) throw new NotFoundError();
  return p;
}

// ---------------------------------------------------------------- inline comments
export async function listComments(ctx: Ctx, planId: string) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c) => {
    await planRow(c, planId);
    return q(c, `select pc.id, pc.section_key, pc.body, pc.parent_id, pc.resolved_at, pc.created_at, pc.author_id, s.full_name as author from os.plan_comments pc left join core.staff s on s.id = pc.author_id where pc.plan_id = $1 and pc.deleted_at is null order by pc.created_at`, [planId]);
  });
}

export async function addComment(ctx: Ctx, planId: string, input: { section_key: string; body: string; parent_id?: string | null }) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    const p = await planRow(c, planId);
    const owner = p.staff_id === ctx.staffId;
    const reviewer = (await isReviewer(c, ctx, p)) || rank(ctx, 'lesson_planner', 'approve') >= 3;
    if (!owner && !reviewer) throw new ForbiddenError('not_a_reviewer');
    const body = (await sys(() => cleanText(c, ctx.orgId, input.body))) ?? '';
    const row = await sys(() => insert<{ id: string }>(c, 'os.plan_comments', { org_id: p.org_id, branch_id: p.branch_id, plan_id: planId, section_key: input.section_key, author_id: ctx.staffId, parent_id: input.parent_id ?? null, body }));
    // the other side hears about it: owner on a reviewer comment, the reviewers of the thread on a reply
    const to = owner ? (await q<{ author_id: string }>(c, `select distinct author_id from os.plan_comments where plan_id = $1 and author_id <> $2 and author_id is not null`, [planId, ctx.staffId])).map((r) => r.author_id) : [p.staff_id];
    await notify(c, { orgId: p.org_id, branchId: p.branch_id, staffIds: to, event: 'plan.review', titleKey: 'notif.lesson2.comment', vars: { who: ctx.staff.full_name, section: ctx.t(`lesson2.section.${input.section_key}`) }, link: `/os/lesson-plans/${planId}`, priority: 'low' });
    return { id: row.id };
  });
}

export async function resolveComment(ctx: Ctx, commentId: string) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    const cm = await maybe<{ id: string; plan_id: string; author_id: string | null }>(c, `select id, plan_id, author_id from os.plan_comments where id = $1 and deleted_at is null`, [commentId]);
    if (!cm) throw new NotFoundError();
    const p = await planRow(c, cm.plan_id);
    if (p.staff_id !== ctx.staffId && cm.author_id !== ctx.staffId && rank(ctx, 'lesson_planner', 'approve') < 3) throw new ForbiddenError();
    await sys(() => update(c, 'os.plan_comments', commentId, { resolved_at: new Date().toISOString(), resolved_by: ctx.staffId }));
    return { ok: true };
  });
}

// ---------------------------------------------------------------- quality rubric (reviewer)
export async function saveQualityScore(ctx: Ctx, planId: string, input: { alignment: number; timing: number; differentiation: number; assessment: number; note?: string }) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    const p = await planRow(c, planId);
    if (!(await isReviewer(c, ctx, p)) && rank(ctx, 'lesson_planner', 'approve') < 3) throw new ForbiddenError('not_a_reviewer');
    const policy = await policyOf(c, ctx.orgId);
    const scores = { alignment: input.alignment, timing: input.timing, differentiation: input.differentiation, assessment: input.assessment };
    const total = weightedQuality(scores, policy.quality_weights);
    const note = await sys(() => cleanText(c, ctx.orgId, input.note));
    const ex = await maybe<{ id: string }>(c, `select id from os.plan_quality_scores where plan_id = $1 and source = 'reviewer' and reviewer_id = $2 and deleted_at is null`, [planId, ctx.staffId]);
    const row = ex ? await sys(() => update(c, 'os.plan_quality_scores', ex.id, { ...scores, total, note })) : await sys(() => insert(c, 'os.plan_quality_scores', { org_id: p.org_id, branch_id: p.branch_id, plan_id: planId, source: 'reviewer', reviewer_id: ctx.staffId, ...scores, total, note, notes: [] }));
    return row;
  });
}

// ---------------------------------------------------------------- review SLA reminders (scheduled)
export async function reviewSlaSweep(c: Tx, branchId: string, today: string): Promise<number> {
  const b = await one<{ org_id: string }>(c, `select org_id from core.branches where id = $1`, [branchId]);
  const policy = await policyOf(c, b.org_id);
  const waiting = await q<PlanRow & { waiting_since: string; hours: number; teacher: string }>(
    c,
    `select lp.*, s.full_name as teacher, greatest(lp.submitted_at, (select max(r.created_at) from os.lesson_plan_reviews r where r.plan_id = lp.id and r.action = 'approve')) as waiting_since,
            extract(epoch from (now() - greatest(lp.submitted_at, coalesce((select max(r.created_at) from os.lesson_plan_reviews r where r.plan_id = lp.id and r.action = 'approve'), lp.submitted_at)))) / 3600 as hours
       from os.lesson_plans lp join core.staff s on s.id = lp.staff_id
      where lp.branch_id = $1 and lp.status in ('submitted','in_review') and lp.submitted_at is not null and lp.deleted_at is null`,
    [branchId],
  );
  let n = 0;
  for (const p of waiting) {
    if (Number(p.hours) < policy.review_sla_hours) continue;
    const steps = await reviewSteps(c, p.org_id, p.level);
    const role = steps[Math.max(0, p.review_seq - 1)];
    const reviewers = role ? await reviewersFor(c, p, role) : [];
    const late = Number(p.hours) >= 2 * policy.review_sla_hours;
    const escalate = late ? [...(await staffWithRole(c, p.org_id, 'academic_coordinator', branchId)), ...(await staffWithRole(c, p.org_id, 'principal', branchId))] : [];
    const sent = await notify(c, { orgId: p.org_id, branchId, staffIds: [...reviewers, ...escalate.filter((x) => x !== p.staff_id)], event: 'plan.review', titleKey: late ? 'notif.lesson2.slaLate' : 'notif.lesson2.sla', vars: { who: p.teacher, hours: Math.round(Number(p.hours)) }, link: `/os/lesson-plans/${p.id}`, dedupeKey: `sla:${p.id}:${late ? 2 : 1}:${today}` });
    if (sent) n++;
  }
  return n;
}

// ---------------------------------------------------------------- plan bank: ratings, what worked, sharing, search
export async function bankFeedback(ctx: Ctx, planId: string, input: { rating: number; what_worked?: string }) {
  need(ctx, 'lesson_planner', 'view');
  return run(ctx, async (c, sys) => {
    const p = await planRow(c, planId);
    if (!p.in_bank) throw new ValidationError('not_in_bank');
    if (p.staff_id === ctx.staffId) throw new ValidationError('cannot_rate_own_plan');
    const note = await sys(() => cleanText(c, ctx.orgId, input.what_worked));
    const ex = await sys(() => maybe<{ id: string; rating: number }>(c, `select id, rating from os.bank_feedback where plan_id = $1 and staff_id = $2`, [planId, ctx.staffId]));
    if (ex) await sys(() => update(c, 'os.bank_feedback', ex.id, { rating: input.rating, what_worked: note, deleted_at: null }));
    else await sys(() => insert(c, 'os.bank_feedback', { org_id: p.org_id, branch_id: p.branch_id, plan_id: planId, staff_id: ctx.staffId, rating: input.rating, what_worked: note }));
    // keep the plan's own counters (the bank list sorts on them) in step: one rating per person
    await sys(() => c.query(`update os.lesson_plans set rating_sum = rating_sum + $2, rating_count = rating_count + $3 where id = $1`, [planId, input.rating - (ex?.rating ?? 0), ex ? 0 : 1]));
    return { ok: true };
  });
}

export async function bankFeedbackList(ctx: Ctx, planId: string) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    await planRow(c, planId);
    return sys(() => q(c, `select f.rating, f.what_worked, f.created_at, s.full_name as teacher, b.name as branch from os.bank_feedback f join core.staff s on s.id = f.staff_id left join core.branches b on b.id = f.branch_id where f.plan_id = $1 and f.deleted_at is null order by f.created_at desc`, [planId]));
  });
}

export async function shareWithGroup(ctx: Ctx, planId: string, share: boolean) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    const p = await planRow(c, planId);
    if (p.staff_id !== ctx.staffId && rank(ctx, 'lesson_planner', 'approve') < 5) throw new ForbiddenError();
    if (!p.in_bank) throw new ValidationError('not_in_bank');
    await sys(() => update(c, 'os.lesson_plans', planId, { share_with_group: share }));
    return { share_with_group: share };
  });
}

/** Bank search: this branch, or every branch of the group that shared (RLS: in_bank and share_with_group). */
export async function bankSearch(ctx: Ctx, opts: { q?: string; scope?: 'branch' | 'group'; subject?: string; grade?: string }) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c) => {
    const params: unknown[] = [ctx.branchId];
    const where = ['lp.in_bank', 'lp.deleted_at is null', opts.scope === 'group' ? `(lp.branch_id <> $1 and lp.share_with_group)` : 'lp.branch_id = $1'];
    if (opts.q) {
      params.push(`%${opts.q}%`);
      where.push(`(t.name ilike $${params.length} or sb.name ilike $${params.length} or pt.name ilike $${params.length})`);
    }
    if (opts.subject) {
      params.push(`%${opts.subject}%`);
      where.push(`sb.name ilike $${params.length}`);
    }
    return q(
      c,
      `select lp.id, lp.plan_date, lp.level, lp.language, lp.usage_count, lp.rating_sum, lp.rating_count, lp.share_with_group, lp.branch_id, b.name as branch, sb.name as subject_name, t.name as topic_name, coalesce(pt.name, t.name) as chapter_name, cl.name as class_name, s.full_name as teacher_name,
              (select count(*)::int from os.plan_materials m where m.plan_id = lp.id and m.deleted_at is null) as materials,
              (select q.total from os.plan_quality_scores q where q.plan_id = lp.id and q.deleted_at is null order by q.source = 'reviewer' desc, q.created_at desc limit 1) as quality
         from os.lesson_plans lp join core.subjects sb on sb.id = lp.subject_id join core.staff s on s.id = lp.staff_id join core.branches b on b.id = lp.branch_id
         left join os.curriculum_topics t on t.id = lp.topic_id left join os.curriculum_topics pt on pt.id = t.parent_topic_id left join core.sections se on se.id = lp.section_id left join core.programmes cl on cl.id = se.programme_id
        where ${where.join(' and ')} order by (lp.rating_sum::numeric / greatest(lp.rating_count, 1)) desc, lp.usage_count desc limit 100`,
      params,
    );
  });
}

// ---------------------------------------------------------------- year rollover: copy forward with a curriculum diff
async function subjectTree(c: Tx, curriculumSubjectId: string): Promise<DiffChapter[]> {
  const chapters = await q<{ id: string; name: string; est_periods: number }>(c, `select t.id, t.name, t.est_periods from os.curriculum_topics t join os.curriculum_units u on u.id = t.unit_id where u.subject_id = $1 and t.kind = 'chapter' and t.deleted_at is null order by u.seq, t.seq`, [curriculumSubjectId]);
  const topics = await q<{ id: string; parent_topic_id: string; name: string }>(c, `select id, parent_topic_id, name from os.curriculum_topics where parent_topic_id = any($1) and deleted_at is null order by seq`, [chapters.map((x) => x.id)]);
  const outcomes = await q<{ topic_id: string; text: string }>(c, `select topic_id, text from os.learning_outcomes where topic_id = any($1) and deleted_at is null`, [topics.map((x) => x.id)]);
  return chapters.map((ch) => ({ name: ch.name, periods: ch.est_periods, topics: topics.filter((t) => t.parent_topic_id === ch.id).map((t) => ({ name: t.name, outcomes: outcomes.filter((o) => o.topic_id === t.id).map((o) => o.text) })) }));
}

async function subjectOfTopic(c: Tx, topicId: string) {
  return maybe<{ subject_id: string; board_id: string; key: string; grade_level: number; name: string; chapter: string; topic: string }>(
    c,
    `select cs.id as subject_id, cs.board_id, b.key, cs.grade_level, cs.name, coalesce(pt.name, t.name) as chapter, t.name as topic from os.curriculum_topics t left join os.curriculum_topics pt on pt.id = t.parent_topic_id
       join os.curriculum_units u on u.id = t.unit_id join os.curriculum_subjects cs on cs.id = u.subject_id join os.curriculum_boards b on b.id = cs.board_id where t.id = $1`,
    [topicId],
  );
}

async function targetSubject(c: Tx, orgId: string, src: { key: string; grade_level: number; name: string; board_id: string }, targetBoardId: string | null) {
  return maybe<{ id: string; board_id: string; syllabus_year: string }>(
    c,
    `select cs.id, cs.board_id, b.syllabus_year from os.curriculum_subjects cs join os.curriculum_boards b on b.id = cs.board_id
      where cs.deleted_at is null and b.deleted_at is null and cs.grade_level = $2 and lower(cs.name) = lower($3) and b.key = $4
        and (($5::uuid is not null and b.id = $5) or ($5::uuid is null and (b.org_id = $1 or b.org_id is null) and b.is_latest))
      order by b.org_id nulls last, b.syllabus_year desc limit 1`,
    [orgId, src.grade_level, src.name, src.key, targetBoardId],
  );
}

export async function curriculumChanges(ctx: Ctx, fromSubjectId: string, toSubjectId: string) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c) => curriculumDiff(await subjectTree(c, fromSubjectId), await subjectTree(c, toSubjectId)));
}

export async function copyForward(ctx: Ctx, input: { plan_ids: string[]; target_board_id?: string; plan_date?: string }) {
  need(ctx, 'lesson_planner', 'create');
  return run(ctx, async (c, sys) => {
    const created: { id: string; from: string; topic_mapped: boolean; chapter: string | null }[] = [];
    const diffs = new Map<string, ReturnType<typeof curriculumDiff> & { from_subject: string; to_subject: string; syllabus_year: string }>();
    for (const id of input.plan_ids) {
      const src = await maybe<PlanRow & { teaching_model: string; inputs: Record<string, unknown> }>(c, `select * from os.lesson_plans where id = $1 and deleted_at is null and (staff_id = $2 or in_bank)`, [id, ctx.staffId]);
      if (!src) continue;
      let topicId: string | null = src.topic_id;
      let mapped = true;
      let chapter: string | null = null;
      if (src.topic_id) {
        const s = await subjectOfTopic(c, src.topic_id);
        if (s) {
          chapter = s.chapter;
          const t = await targetSubject(c, ctx.orgId, s, input.target_board_id ?? null);
          if (t && t.id !== s.subject_id) {
            if (!diffs.has(`${s.subject_id}:${t.id}`)) diffs.set(`${s.subject_id}:${t.id}`, { ...curriculumDiff(await subjectTree(c, s.subject_id), await subjectTree(c, t.id)), from_subject: s.subject_id, to_subject: t.id, syllabus_year: t.syllabus_year });
            const hit = await maybe<{ id: string }>(
              c,
              `select t.id from os.curriculum_topics t left join os.curriculum_topics pt on pt.id = t.parent_topic_id join os.curriculum_units u on u.id = t.unit_id
                where u.subject_id = $1 and t.deleted_at is null and lower(coalesce(pt.name, t.name)) = lower($2) and (lower(t.name) = lower($3) or t.kind = 'chapter')
                order by (lower(t.name) = lower($3)) desc limit 1`,
              [t.id, s.chapter, s.topic],
            );
            topicId = hit?.id ?? null;
            mapped = !!hit;
          }
        }
      }
      const copy = await insert<{ id: string }>(c, 'os.lesson_plans', {
        org_id: ctx.orgId,
        branch_id: ctx.branchId,
        level: src.level === 'cover' ? 'daily' : src.level,
        staff_id: ctx.staffId,
        section_id: null,
        section_ids: [],
        subject_id: src.subject_id,
        topic_id: topicId,
        plan_date: input.plan_date ?? null,
        period_count: src.period_count,
        period_minutes: src.period_minutes,
        teaching_model: src.teaching_model,
        template_id: src.template_id,
        content: { ...src.content, reflection: '' },
        language: src.language,
        status: 'draft',
        source_plan_id: id,
        inputs: { copy_forward: { from_plan: id, topic_mapped: mapped, chapter } },
      });
      await insert(c, 'os.lesson_plan_versions', { org_id: ctx.orgId, branch_id: ctx.branchId, plan_id: copy.id, version: 1, content: src.content, note: `copy_forward:${id}` });
      await sys(() => c.query(`update os.lesson_plans set usage_count = usage_count + 1 where id = $1`, [id]));
      created.push({ id: copy.id, from: id, topic_mapped: mapped, chapter });
    }
    if (!created.length) throw new NotFoundError();
    return { created, diffs: [...diffs.values()] };
  });
}

// ---------------------------------------------------------------- coordinator dashboard
export async function coordinatorDashboard(ctx: Ctx, opts: { from?: string; to?: string }) {
  needModule(ctx, 'lesson_planner');
  if (rank(ctx, 'lesson_planner', 'view') < 3 && rank(ctx, 'lesson_planner', 'approve') < 3) throw new ForbiddenError('missing_permission:lesson_planner.view');
  return run(ctx, async (c, sys) => {
    const today = localToday(ctx);
    const from = opts.from ?? addDays(today, -7);
    const to = opts.to ?? addDays(today, 7);
    const policy = await policyOf(c, ctx.orgId);
    return sys(async () => {
      const plans = await q<{ staff_id: string; teacher: string; due: number; submitted_on_time: number; late: number; missing: number; in_review: number; returned: number; quality: number | null }>(
        c,
        `select s.id as staff_id, s.full_name as teacher,
                count(lp.id) filter (where lp.due_at is not null)::int as due,
                count(lp.id) filter (where lp.submitted_at is not null and (lp.due_at is null or lp.submitted_at <= lp.due_at))::int as submitted_on_time,
                count(lp.id) filter (where lp.submitted_at > lp.due_at)::int as late,
                count(lp.id) filter (where lp.submitted_at is null and lp.due_at < now())::int as missing,
                count(lp.id) filter (where lp.status in ('submitted','in_review'))::int as in_review,
                count(lp.id) filter (where lp.status = 'returned')::int as returned,
                round(avg((select q.total from os.plan_quality_scores q where q.plan_id = lp.id and q.deleted_at is null order by q.source = 'reviewer' desc limit 1)))::int as quality
           from core.staff s left join os.lesson_plans lp on lp.staff_id = s.id and lp.level = 'daily' and lp.plan_date between $2 and $3 and lp.deleted_at is null
          where s.branch_id = $1 and s.is_teaching and s.deleted_at is null and s.status = 'active' group by s.id, s.full_name order by missing desc, late desc, s.full_name`,
        [ctx.branchId, from, to],
      );
      const queue = await q<{ id: string; teacher: string; subject: string; topic: string | null; hours: number; status: string }>(
        c,
        `select lp.id, s.full_name as teacher, sb.name as subject, t.name as topic, lp.status, round(extract(epoch from (now() - lp.submitted_at)) / 3600)::int as hours
           from os.lesson_plans lp join core.staff s on s.id = lp.staff_id join core.subjects sb on sb.id = lp.subject_id left join os.curriculum_topics t on t.id = lp.topic_id
          where lp.branch_id = $1 and lp.status in ('submitted','in_review') and lp.deleted_at is null order by lp.submitted_at limit 50`,
        [ctx.branchId],
      );
      const coverage = await q<{ section: string; subject: string; teacher: string | null; status: string | null; days_behind: number | null; pct: number | null; first_slip: unknown; section_id: string; subject_id: string }>(
        c,
        `select g.section_id, g.subject_id, cl.name || ' ' || se.name as section, sb.name as subject, s.full_name as teacher, g.status, g.days_behind, (g.forecast->>'pctCovered')::numeric as pct, g.forecast->'firstSlip' as first_slip
           from os.pacing_guides g join core.sections se on se.id = g.section_id join core.programmes cl on cl.id = se.programme_id join core.subjects sb on sb.id = g.subject_id left join core.staff s on s.id = g.staff_id
          where g.branch_id = $1 and g.deleted_at is null order by g.days_behind desc nulls last limit 100`,
        [ctx.branchId],
      );
      const bySubject = new Map<string, { subject: string; classes: number; behind: number; critical: number; avg_pct: number }>();
      for (const r of coverage) {
        const x = bySubject.get(r.subject) ?? { subject: r.subject, classes: 0, behind: 0, critical: 0, avg_pct: 0 };
        x.avg_pct = Math.round(((x.avg_pct * x.classes) + Number(r.pct ?? 0)) / (x.classes + 1));
        x.classes++;
        if ((r.days_behind ?? 0) > policy.at_risk_days) x.behind++;
        if (r.status === 'critical') x.critical++;
        bySubject.set(r.subject, x);
      }
      const byTeacher = new Map<string, { teacher: string; classes: number; at_risk: number; max_days_behind: number }>();
      for (const r of coverage) {
        const k = r.teacher ?? '—';
        const x = byTeacher.get(k) ?? { teacher: k, classes: 0, at_risk: 0, max_days_behind: 0 };
        x.classes++;
        if (r.status && r.status !== 'on_track') x.at_risk++;
        x.max_days_behind = Math.max(x.max_days_behind, r.days_behind ?? 0);
        byTeacher.set(k, x);
      }
      const signals = await q<{ section: string; subject: string; lessons: number; avg_correct: number | null; ran_over: number; reteach: number; section_id: string; subject_id: string }>(
        c,
        `select r.section_id, r.subject_id, cl.name || ' ' || se.name as section, sb.name as subject, count(*)::int as lessons,
                round(avg((select avg((e->>'pct_correct')::numeric) from jsonb_array_elements(r.exit_results) e)))::int as avg_correct,
                count(*) filter (where r.pace = 'ran_over')::int as ran_over, count(*) filter (where cardinality(r.reteach) > 0)::int as reteach
           from os.lesson_reflections r join core.sections se on se.id = r.section_id join core.programmes cl on cl.id = se.programme_id join core.subjects sb on sb.id = r.subject_id
          where r.branch_id = $1 and r.date >= $2 and r.deleted_at is null group by r.section_id, r.subject_id, cl.name, se.name, sb.name order by avg_correct nulls last limit 50`,
        [ctx.branchId, addDays(today, -14)],
      );
      const covers = await one<{ assigned: number; opened: number; delivered: number }>(
        c,
        `select count(*)::int as assigned, count(h.opened_at)::int as opened, count(*) filter (where h.delivered)::int as delivered from os.substitutions su left join os.cover_handoffs h on h.substitution_id = su.id
          where su.branch_id = $1 and su.status = 'assigned' and su.date between $2 and $3 and su.deleted_at is null`,
        [ctx.branchId, addDays(today, -7), today],
      );
      const totals = {
        due: plans.reduce((s, p) => s + p.due, 0),
        late: plans.reduce((s, p) => s + p.late, 0),
        missing: plans.reduce((s, p) => s + p.missing, 0),
        in_review: queue.length,
        sla_breached: queue.filter((x) => x.hours >= policy.review_sla_hours).length,
        avg_quality: (() => {
          const qs = plans.map((p) => p.quality).filter((x): x is number => x != null);
          return qs.length ? Math.round(qs.reduce((s, x) => s + x, 0) / qs.length) : null;
        })(),
        classes_behind: coverage.filter((r) => r.status && r.status !== 'on_track').length,
        weak_signals: signals.filter((s) => s.avg_correct != null && s.avg_correct < policy.reflection_low_pct).length,
      };
      return { from, to, totals, plans, queue, coverage, by_subject: [...bySubject.values()], by_teacher: [...byTeacher.values()], signals, covers, policy: { review_sla_hours: policy.review_sla_hours, reflection_low_pct: policy.reflection_low_pct, at_risk_days: policy.at_risk_days } };
    });
  });
}

// ---------------------------------------------------------------- planning policy (settings screen and designer)
export async function getPolicy(ctx: Ctx) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c) => policyOf(c, ctx.orgId));
}

export async function savePolicy(ctx: Ctx, input: Partial<PlanningPolicy>) {
  need(ctx, 'lesson_planner', 'configure');
  const settings = planningPolicySchema.parse({ ...DEFAULT_PLANNING_POLICY, ...input, key: 'school' });
  return run(ctx, async (c) => {
    const ex = await maybe<{ id: string }>(c, `select id from os.planning_policies where org_id = $1 and key = 'school'`, [ctx.orgId]);
    if (ex) await update(c, 'os.planning_policies', ex.id, { settings, deleted_at: null });
    else await insert(c, 'os.planning_policies', { org_id: ctx.orgId, key: 'school', name: 'Planning policy', settings });
    return settings;
  });
}
