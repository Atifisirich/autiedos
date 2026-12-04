/**
 * Teach -> reflect -> adapt, class profiles and the v2 daily plan (lesson planning specialty).
 *  - A teacher records a 20-second class-level reflection after a lesson (phone); it logs the class (coverage updates
 *    automatically), moves a delivered plan to "reflected", refreshes the pacing forecast and becomes the signal the
 *    next plan for that section and subject opens with (reteach or retrieval warm-up).
 *  - Plans use the class profile (counts only), the pacing context, the curriculum map and the reflection signal;
 *    output is validated (timings, outcomes, mandatory sections, Bloom balance, alignment) and repaired.
 */
import {
  alignmentCheck,
  applyWarmUp,
  bloomBalance,
  classProfileSchema,
  dailyPlanSchema,
  fixTimings,
  groupingSuggestion,
  isoWeekday,
  materialBloomLevels,
  materialSchema,
  planAssessmentItems,
  planBloomLevels,
  planQuality,
  validatePlan,
  type ClassProfile,
  type DailyPlan,
  type LessonReflectionInput,
} from '@autoed/shared';
import { ForbiddenError, NotFoundError, ValidationError, insert, maybe, one, q, update, type Tx } from '../../db';
import { localToday, need, needModule, rank, run, type Ctx } from '../../core';
import { generate } from '../ai';
import { currentVersionId } from '../timetable';
import { planDueAt, searchDocuments, templateFor, topicContext } from '../planning';
import { cleanText, policyOf, profileOf, reflectionsFor, signalOf, teachesClass } from './context';
import { refreshForecast, type PacingGuideRow } from './pacing';
import { PLAN_V2_JSON_SCHEMA, planPromptV2, planSystemV2 } from './prompts';

const MODEL_NAMES: Record<string, string> = { '5E': '5E (Engage, Explore, Explain, Elaborate, Evaluate)', gradual_release: 'Gradual Release (I do, we do, you do)', experiential: 'Experiential Learning Cycle', inquiry: 'Inquiry-based', direct: 'Direct Instruction', flipped: 'Flipped classroom', school: "the school's own format" };

// ---------------------------------------------------------------- class profiles
export async function getClassProfile(ctx: Ctx, sectionId: string, subjectId: string | null) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c) => {
    const { profile, saved } = await profileOf(c, sectionId, subjectId);
    return { profile, saved, groups: groupingSuggestion(profile) };
  });
}

export async function saveClassProfile(ctx: Ctx, input: ClassProfile & { section_id: string; subject_id?: string | null }) {
  need(ctx, 'lesson_planner', 'create');
  const { section_id, subject_id, ...rest } = input;
  const profile = classProfileSchema.parse(rest);
  if (profile.below + profile.at + profile.above > profile.size || profile.eal > profile.size || profile.sen > profile.size) throw new ValidationError('counts_exceed_size');
  return run(ctx, async (c) => {
    const sec = await maybe<{ branch_id: string }>(c, `select p.branch_id from core.sections se join core.programmes p on p.id = se.programme_id where se.id = $1`, [section_id]);
    if (!sec) throw new NotFoundError('section');
    const ex = await maybe<{ id: string }>(c, `select id from os.class_profiles where section_id = $1 and subject_id is not distinct from $2`, [section_id, subject_id ?? null]);
    const row = ex ? await update(c, 'os.class_profiles', ex.id, { profile, deleted_at: null }) : await insert(c, 'os.class_profiles', { org_id: ctx.orgId, branch_id: sec.branch_id, section_id, subject_id: subject_id ?? null, profile });
    return { ...row, groups: groupingSuggestion(profile) };
  });
}

// ---------------------------------------------------------------- reflections
export async function saveReflection(ctx: Ctx, input: LessonReflectionInput) {
  need(ctx, 'lesson_planner', 'create');
  return run(ctx, async (c, sys) => {
    const sec = await maybe<{ branch_id: string }>(c, `select p.branch_id from core.sections se join core.programmes p on p.id = se.programme_id where se.id = $1`, [input.section_id]);
    if (!sec) throw new NotFoundError('section');
    const plan = input.plan_id ? await maybe<{ id: string; staff_id: string; status: string; topic_id: string | null; period_count: number; content: Record<string, unknown> }>(c, `select id, staff_id, status, topic_id, period_count, content from os.lesson_plans where id = $1`, [input.plan_id]) : null;
    if (input.plan_id && !plan) throw new NotFoundError('plan');
    const mine = await teachesClass(c, ctx.staffId, input.section_id, input.subject_id);
    const covering = await maybe(c, `select 1 from os.substitutions where substitute_staff_id = $1 and section_id = $2 and date = $3 and status = 'assigned' and deleted_at is null`, [ctx.staffId, input.section_id, input.date]);
    if (!mine && !covering && plan?.staff_id !== ctx.staffId) throw new ForbiddenError('not_your_class');
    // class-level only: names, phones and e-mails are removed from the notes before anything is stored
    const reteach: string[] = [];
    for (const r of input.reteach) {
      const t = await sys(() => cleanText(c, ctx.orgId, r));
      if (t) reteach.push(t.slice(0, 120));
    }
    const whatWorked = await sys(() => cleanText(c, ctx.orgId, input.what_worked));
    const topicId = input.topic_id ?? plan?.topic_id ?? null;
    const row = {
      org_id: ctx.orgId,
      branch_id: sec.branch_id,
      plan_id: input.plan_id ?? null,
      section_id: input.section_id,
      subject_id: input.subject_id,
      topic_id: topicId,
      staff_id: ctx.staffId,
      date: input.date,
      period_seq: input.period_seq ?? null,
      pace: input.pace,
      minutes_delta: input.minutes_delta,
      reteach,
      exit_results: input.exit_results,
      understood_pct: input.understood_pct ?? null,
      what_worked: whatWorked,
      client_id: input.client_id ?? null,
    };
    const ex = await maybe<{ id: string; client_id: string | null }>(c, `select id, client_id from os.lesson_reflections where section_id = $1 and subject_id = $2 and date = $3 and coalesce(period_seq, 0) = coalesce($4::int, 0) and deleted_at is null`, [input.section_id, input.subject_id, input.date, input.period_seq ?? null]);
    if (ex && input.client_id && ex.client_id === input.client_id) return { id: ex.id, status: 'duplicate' };
    const saved = ex ? await sys(() => update<{ id: string }>(c, 'os.lesson_reflections', ex.id, row)) : await insert<{ id: string }>(c, 'os.lesson_reflections', row);
    // the lesson counts for coverage: a class log for the period (if none was written yet)
    let seq = input.period_seq ?? null;
    if (!seq) {
      const vid = await currentVersionId(c, sec.branch_id, input.date);
      seq = vid ? (await maybe<{ period_seq: number }>(c, `select period_seq from core.timetable_entries where version_id = $1 and day = $2 and section_id = $3 and subject_id = $4 order by period_seq limit 1`, [vid, isoWeekday(input.date), input.section_id, input.subject_id]))?.period_seq ?? null : null;
    }
    if (seq) {
      const topicName = topicId ? (await maybe<{ name: string }>(c, `select name from os.curriculum_topics where id = $1`, [topicId]))?.name ?? null : null;
      await sys(() =>
        c.query(
          `insert into os.class_logs (org_id, branch_id, section_id, subject_id, staff_id, date, period_seq, topic_id, lesson_plan_id, taught_as_planned, topic_text)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (section_id, date, period_seq) do nothing`,
          [ctx.orgId, sec.branch_id, input.section_id, input.subject_id, ctx.staffId, input.date, seq, topicId, input.plan_id ?? null, input.pace === 'as_planned', topicName ?? ctx.t('classLog.taughtAsPlanned')],
        ),
      );
    }
    // the plan moves along the workflow: approved -> delivered -> reflected
    if (plan && plan.staff_id === ctx.staffId) {
      const summary = [ctx.t(`lesson2.pace.${input.pace}`), ...reteach.map((r) => `${ctx.t('lesson2.reteach')}: ${r}`), whatWorked ?? ''].filter(Boolean).join(' · ');
      if (plan.status === 'approved') await sys(() => update(c, 'os.lesson_plans', plan.id, { status: 'delivered', delivered_at: new Date().toISOString() }));
      if (['approved', 'delivered'].includes(plan.status)) await sys(() => update(c, 'os.lesson_plans', plan.id, { status: 'reflected', reflection: summary, content: { ...plan.content, reflection: summary } }));
    }
    // coverage forecast follows the class log right away
    const g = await sys(() => maybe<PacingGuideRow>(c, `select * from os.pacing_guides where section_id = $1 and subject_id = $2 and deleted_at is null order by created_at desc limit 1`, [input.section_id, input.subject_id]));
    if (g) await sys(() => refreshForecast(c, g, localToday(ctx)).catch(() => g));
    const policy = await policyOf(c, ctx.orgId);
    const signal = signalOf(await reflectionsFor(c, input.section_id, input.subject_id, 3), policy);
    return { id: saved.id, signal };
  });
}

/** Reflection history of a section-subject, grouped by unit (chapter), with the current signal. */
export async function reflectionHistory(ctx: Ctx, sectionId: string, subjectId: string) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c) => {
    const rows = await reflectionsFor(c, sectionId, subjectId, 100);
    const policy = await policyOf(c, ctx.orgId);
    const units = new Map<string, { chapter_id: string | null; chapter: string | null; lessons: number; avg_correct: number | null; ran_over: number; reteach: string[] }>();
    for (const r of rows) {
      const k = r.chapter_id ?? 'none';
      const u = units.get(k) ?? { chapter_id: r.chapter_id, chapter: r.chapter, lessons: 0, avg_correct: null, ran_over: 0, reteach: [] };
      u.lessons++;
      if (r.pace === 'ran_over') u.ran_over++;
      const pcts = (r.exit_results ?? []).map((e) => e.pct_correct);
      if (pcts.length) u.avg_correct = Math.round(((u.avg_correct ?? 0) * (u.lessons - 1) + pcts.reduce((s, x) => s + x, 0) / pcts.length) / u.lessons);
      u.reteach.push(...(r.reteach ?? []));
      units.set(k, u);
    }
    return { reflections: rows, units: [...units.values()], signal: signalOf(rows.slice(0, 3), policy), low_pct: policy.reflection_low_pct, prompts: policy.reflection_prompts };
  });
}

/** Today's periods of the signed-in teacher (and covers), with the plan and whether a reflection was recorded. */
export async function reflectToday(ctx: Ctx, date?: string) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c) => {
    const day = date ?? localToday(ctx);
    const vid = await currentVersionId(c, ctx.branchId, day);
    const own = vid
      ? await q<{ period_seq: number; section_id: string; subject_id: string | null; section: string; subject: string | null }>(
          c,
          `select e.period_seq, e.section_id, e.subject_id, cl.name || ' ' || se.name as section, sb.name as subject from core.timetable_entries e join core.sections se on se.id = e.section_id
             join core.programmes cl on cl.id = se.programme_id left join core.subjects sb on sb.id = e.subject_id where e.version_id = $1 and e.day = $2 and e.staff_id = $3 and e.deleted_at is null order by e.period_seq`,
          [vid, isoWeekday(day), ctx.staffId],
        )
      : [];
    const covers = await q<{ period_seq: number; section_id: string; subject_id: string | null; section: string; subject: string | null; substitution_id: string }>(
      c,
      `select su.period_seq, su.section_id, su.subject_id, cl.name || ' ' || se.name as section, sb.name as subject, su.id as substitution_id from os.substitutions su join core.sections se on se.id = su.section_id
         join core.programmes cl on cl.id = se.programme_id left join core.subjects sb on sb.id = su.subject_id where su.substitute_staff_id = $1 and su.date = $2 and su.status = 'assigned' and su.deleted_at is null order by su.period_seq`,
      [ctx.staffId, day],
    );
    const policy = await policyOf(c, ctx.orgId);
    const out = [];
    for (const p of [...own.map((x) => ({ ...x, substitution_id: null as string | null })), ...covers].sort((a, b) => a.period_seq - b.period_seq)) {
      if (!p.subject_id) continue;
      const plan = await maybe<{ id: string; status: string; topic: string | null; exit_ticket: unknown }>(
        c,
        `select lp.id, lp.status, t.name as topic, lp.content->'exit_ticket' as exit_ticket from os.lesson_plans lp left join os.curriculum_topics t on t.id = lp.topic_id
          where lp.plan_date = $1 and $2 = any(lp.section_ids) and lp.subject_id = $3 and lp.level in ('daily','cover') and lp.deleted_at is null order by lp.level = 'daily' desc, lp.created_at desc limit 1`,
        [day, p.section_id, p.subject_id],
      );
      const refl = await maybe<{ id: string }>(c, `select id from os.lesson_reflections where section_id = $1 and subject_id = $2 and date = $3 and coalesce(period_seq, 0) = $4 and deleted_at is null`, [p.section_id, p.subject_id, day, p.period_seq]);
      out.push({ ...p, date: day, plan_id: plan?.id ?? null, plan_status: plan?.status ?? null, topic: plan?.topic ?? null, exit_questions: Array.isArray(plan?.exit_ticket) ? (plan!.exit_ticket as { question: string }[]).map((e) => e.question) : [], reflected: !!refl });
    }
    return { date: day, periods: out, prompts: policy.reflection_prompts };
  });
}

// ---------------------------------------------------------------- v2 daily plan
export async function generatePlanV2(ctx: Ctx, input: { section_ids: string[]; subject_id: string; topic_id: string; plan_date: string; period_count: number; period_minutes: number; teaching_model: string; resources: string[]; notes?: string; language?: 'en' | 'hi' | 'te'; class_profile?: ClassProfile; use_reflections: boolean }) {
  need(ctx, 'lesson_planner', 'create');
  return run(ctx, async (c, sys) => {
    const sections = await q<{ id: string; wing_id: string; branch_id: string }>(c, `select se.id, cl.wing_id, cl.branch_id from core.sections se join core.programmes cl on cl.id = se.programme_id where se.id = any($1)`, [input.section_ids]);
    if (sections.length !== input.section_ids.length) throw new NotFoundError('section');
    const subject = await one<{ id: string; name: string; content_language: string }>(c, `select id, name, content_language from core.subjects where id = $1`, [input.subject_id]);
    const tc = await topicContext(c, input.topic_id);
    const template = await templateFor(c, ctx.orgId, sections[0]!.wing_id);
    const policy = await policyOf(c, ctx.orgId);
    const language = subject.content_language === 'hi' || subject.content_language === 'te' ? subject.content_language : input.language ?? 'en';
    const profile = input.class_profile ?? (await profileOf(c, input.section_ids[0]!, input.subject_id)).profile;
    const groups = groupingSuggestion(profile);
    const signal = input.use_reflections ? signalOf(await reflectionsFor(c, input.section_ids[0]!, input.subject_id, 3), policy) : null;
    const usedSignal = signal && signal.warmUp !== 'none' ? signal : null;
    // pacing context: where this lesson sits against the plan and the next exam
    const guide = await maybe<PacingGuideRow>(c, `select * from os.pacing_guides where section_id = $1 and subject_id = $2 and deleted_at is null order by created_at desc limit 1`, [input.section_ids[0], input.subject_id]);
    const f = guide?.forecast;
    const pacing = f ? `${f.teachingDaysBehind > 0 ? `${f.teachingDaysBehind} teaching days behind the pacing guide` : f.teachingDaysBehind < 0 ? `${-f.teachingDaysBehind} teaching days ahead` : 'on pace'}; pace ${f.pace}.${f.firstSlip ? ` At this pace "${f.firstSlip.name}" finishes after ${f.firstSlip.exam}: keep the lesson focused, move extra practice to homework.` : ''}` : null;
    const passages = (await searchDocuments(c, ctx.orgId, `${tc.chapter} ${tc.topic}`, 3)).map((p) => p.content.slice(0, 500));
    const unit = await maybe<{ content: Record<string, unknown> }>(c, `select content from os.lesson_plans where level = 'unit' and subject_id = $1 and topic_id in (select parent_topic_id from os.curriculum_topics where id = $2) and staff_id = $3 order by created_at desc limit 1`, [input.subject_id, input.topic_id, ctx.staffId]);
    const total = input.period_minutes * input.period_count;
    const notes = await sys(() => cleanText(c, ctx.orgId, input.notes));
    const prompt = planPromptV2({
      tc,
      total,
      periodCount: input.period_count,
      periodMinutes: input.period_minutes,
      model: MODEL_NAMES[input.teaching_model] ?? input.teaching_model,
      resources: input.resources.length ? input.resources : profile.resources,
      profile,
      groups,
      signal: usedSignal,
      pacing,
      unitSummary: unit ? JSON.stringify(unit.content).slice(0, 1200) : null,
      passages,
      mandatory: template.sections.filter((s) => s.mandatory).map((s) => s.name),
      notes,
      bloomHigherMin: policy.bloom_higher_min,
    });
    const outcomeCodes = tc.outcomes.map((o) => o.code);
    const repair = (p: DailyPlan): DailyPlan => {
      let out = fixTimings(p, total);
      if (usedSignal) out = applyWarmUp(out, usedSignal, total, language);
      // grouping sizes always come from the profile counts, never from the model
      if (out.differentiation.groups?.length) out = { ...out, differentiation: { ...out.differentiation, groups: out.differentiation.groups.map((g) => ({ ...g, size: groups.find((x) => x.key === g.key)?.size ?? g.size })) } };
      return out;
    };
    const gen = await sys(() =>
      generate<DailyPlan>(c, {
        orgId: ctx.orgId,
        branchId: ctx.branchId,
        staffId: ctx.staffId,
        action: 'daily_plan',
        tier: 'strong',
        system: planSystemV2(tc.board, language),
        prompt,
        jsonSchema: PLAN_V2_JSON_SCHEMA,
        zod: dailyPlanSchema,
        mockContext: { ...tc, v2: true, periodMinutes: input.period_minutes, periodCount: input.period_count, model: input.teaching_model, language, resources: input.resources, profile, groups, signal: usedSignal },
        repair,
        validate: (p) => validatePlan(p, { periodMinutes: input.period_minutes, periodCount: input.period_count, outcomeCodes, sections: template.sections, quality: { bloomHigherMin: policy.bloom_higher_min, requireAlignment: true } }).map((i) => i.code),
        linked: { type: 'lesson_plan' },
        logInput: { subject: subject.name, board: tc.board, stage: tc.stage, chapter: tc.chapter, topic: tc.topic, minutes: total, model: input.teaching_model, language, profile: { size: profile.size, below: profile.below, at: profile.at, above: profile.above, eal: profile.eal, sen: profile.sen }, signal: usedSignal?.warmUp ?? 'none', v2: true },
      }),
    );
    const plan = await insert<{ id: string }>(c, 'os.lesson_plans', {
      org_id: ctx.orgId,
      branch_id: ctx.branchId,
      level: 'daily',
      staff_id: ctx.staffId,
      section_id: input.section_ids[0],
      section_ids: input.section_ids,
      subject_id: input.subject_id,
      topic_id: input.topic_id,
      plan_date: input.plan_date,
      period_count: input.period_count,
      period_minutes: input.period_minutes,
      teaching_model: input.teaching_model,
      template_id: template.id,
      inputs: { ...input, notes, class_profile: profile, specialty: true, signal: usedSignal },
      content: gen.output,
      language,
      status: 'draft',
      confirmed_by_teacher: false,
      ai_generation_id: gen.generationId,
      due_at: await planDueAt(c, ctx, input.plan_date),
    });
    await insert(c, 'os.lesson_plan_versions', { org_id: ctx.orgId, branch_id: ctx.branchId, plan_id: plan.id, version: 1, content: gen.output, note: 'ai:v2' });
    await sys(() => c.query(`update core.ai_generations set linked_id = $2 where id = $1`, [gen.generationId, plan.id]));
    return { id: plan.id, credits: gen.credits, attempts: gen.attempts, warm_up: usedSignal?.warmUp ?? 'none' };
  });
}

// ---------------------------------------------------------------- insights: quality, Bloom, alignment, tags
export async function planInsights(ctx: Ctx, planId: string) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    const p = await maybe<{ id: string; org_id: string; branch_id: string; level: string; content: Record<string, unknown>; period_minutes: number; period_count: number; topic_id: string | null; section_id: string | null; subject_id: string; staff_id: string; updated_at: string }>(
      c,
      `select id, org_id, branch_id, level, content, period_minutes, period_count, topic_id, section_id, subject_id, staff_id, updated_at from os.lesson_plans where id = $1 and deleted_at is null`,
      [planId],
    );
    if (!p) throw new NotFoundError();
    const parsed = dailyPlanSchema.safeParse(p.content);
    if (!parsed.success) return { plan_id: planId, daily: false };
    const plan = parsed.data;
    const policy = await policyOf(c, ctx.orgId);
    const total = p.period_minutes * p.period_count;
    const auto = planQuality(plan, { totalMinutes: total, weights: policy.quality_weights, bloomHigherMin: policy.bloom_higher_min });
    // store the automatic score (dashboard averages); reviewers add their own rows
    // (upsert: two screens may ask for the insights at the same moment)
    const scoreRow = { ...auto.scores, total: auto.total, notes: auto.notes };
    await sys(() =>
      insert(c, 'os.plan_quality_scores', { org_id: p.org_id, branch_id: p.branch_id, plan_id: planId, source: 'auto', ...scoreRow }, {
        onConflict: `(plan_id) where source = 'auto' and deleted_at is null do update set alignment = excluded.alignment, timing = excluded.timing, differentiation = excluded.differentiation, assessment = excluded.assessment, total = excluded.total, notes = excluded.notes`,
      }),
    );
    const reviewer = await q(c, `select q.*, s.full_name as reviewer_name from os.plan_quality_scores q left join core.staff s on s.id = q.reviewer_id where q.plan_id = $1 and q.source = 'reviewer' and q.deleted_at is null order by q.created_at desc`, [planId]);
    const materials = await q<{ kind: string; content: unknown }>(c, `select kind, content from os.plan_materials where plan_id = $1 and deleted_at is null`, [planId]);
    const matItems = materials.flatMap((m) => {
      const mm = materialSchema.safeParse(m.content);
      return mm.success ? mm.data.items : [];
    });
    const alignPlan = alignmentCheck(plan.objectives, planAssessmentItems(plan));
    const alignAll = alignmentCheck(plan.objectives, [...planAssessmentItems(plan), ...matItems]);
    const bloomPlan = bloomBalance(planBloomLevels(plan), { higherMin: policy.bloom_higher_min });
    const bloomMaterials = bloomBalance(
      materials.flatMap((m) => {
        const mm = materialSchema.safeParse(m.content);
        return mm.success ? materialBloomLevels(mm.data) : [];
      }),
      { higherMin: policy.bloom_higher_min },
    );
    const tc = p.topic_id ? await topicContext(c, p.topic_id).catch(() => null) : null;
    const be = plan.board_elements;
    const tags = {
      board: tc?.board ?? null,
      outcomes: (tc?.outcomes ?? []).map((o) => ({ ...o, used: plan.objectives.some((x) => x.outcome_codes.includes(o.code)) })),
      competencies: be.competencies,
      nep_elements: be.nep_elements,
      command_words: be.command_words ?? [],
      assessment_objectives: be.assessment_objectives,
      learning_objective_codes: be.learning_objective_codes ?? [...new Set(plan.objectives.flatMap((o) => o.outcome_codes))],
      map_competencies: tc?.competencies ?? [],
    };
    const reflections = p.section_id ? await q(c, `select date::text, pace, exit_results, reteach, understood_pct from os.lesson_reflections where plan_id = $1 and deleted_at is null order by date desc`, [planId]) : [];
    return {
      plan_id: planId,
      daily: true,
      quality: { auto, reviewer, weights: policy.quality_weights },
      bloom: { plan: bloomPlan, materials: bloomMaterials, target: policy.bloom_higher_min },
      alignment: { plan: alignPlan, with_materials: alignAll, objectives: plan.objectives.map((o) => o.text) },
      tags,
      warm_up: plan.warm_up ?? null,
      groups: plan.differentiation.groups ?? null,
      bilingual: plan.bilingual ?? null,
      reflections,
      can_review: rank(ctx, 'lesson_planner', 'approve') > 0,
    };
  });
}

