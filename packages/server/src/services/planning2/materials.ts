/**
 * Material generation from one plan (lesson planning specialty): worksheet (tiered), quiz, exit ticket, rubric,
 * homework, vocabulary, board-work layout, discussion questions. Each is tied to the plan's objectives and Bloom levels,
 * validated and repaired by the AI pipeline, saved as a plan attachment (os.plan_materials, versioned) and printable
 * (the web print page renders clean HTML). Questions of quizzes, worksheets, exit tickets and homework are linked into
 * the school's question bank (core.question_bank, draft, source ai) when the teacher may add questions.
 */
import { MATERIAL_JSON_SCHEMA, alignmentCheck, bloomBalance, dailyPlanSchema, materialBloomLevels, materialSchema, validateMaterial, type Material, type MaterialKind } from '@autoed/shared';
import { NotFoundError, ValidationError, insert, maybe, q, update, type Tx } from '../../db';
import { need, needModule, rank, run, type Ctx } from '../../core';
import { generate } from '../ai';
import { topicContext } from '../planning';
import { policyOf, profileOf } from './context';
import { materialPrompt, materialSystem } from './prompts';

const BANKABLE: MaterialKind[] = ['quiz', 'worksheet', 'exit_ticket', 'homework'];

interface PlanForMaterial {
  id: string;
  org_id: string;
  branch_id: string;
  staff_id: string;
  section_id: string | null;
  subject_id: string;
  topic_id: string | null;
  language: string;
  content: Record<string, unknown>;
  programme_id: string | null;
}

async function loadPlan(c: Tx, planId: string): Promise<PlanForMaterial> {
  const p = await maybe<PlanForMaterial>(c, `select lp.id, lp.org_id, lp.branch_id, lp.staff_id, lp.section_id, lp.subject_id, lp.topic_id, lp.language, lp.content, se.programme_id from os.lesson_plans lp left join core.sections se on se.id = lp.section_id where lp.id = $1 and lp.deleted_at is null`, [planId]);
  if (!p) throw new NotFoundError();
  return p;
}

export async function generateMaterial(ctx: Ctx, planId: string, input: { kind: MaterialKind; link_to_bank: boolean }) {
  need(ctx, 'lesson_planner', 'create');
  return run(ctx, async (c, sys) => {
    const p = await loadPlan(c, planId);
    const parsed = dailyPlanSchema.safeParse(p.content);
    if (!parsed.success) throw new ValidationError('not_a_daily_plan');
    const plan = parsed.data;
    const tc = p.topic_id ? await topicContext(c, p.topic_id) : { topic: '', chapter: '', subject: '', stage: '', board: 'CBSE', language: p.language, outcomes: [], competencies: [] };
    const profile = p.section_id ? (await profileOf(c, p.section_id, p.subject_id)).profile : null;
    const policy = await policyOf(c, ctx.orgId);
    const gen = await sys(() =>
      generate<Material>(c, {
        orgId: ctx.orgId,
        branchId: ctx.branchId,
        staffId: ctx.staffId,
        action: 'lesson_material',
        tier: 'strong',
        system: materialSystem(tc.board, p.language),
        prompt: materialPrompt(input.kind, { tc, objectives: plan.objectives, vocabulary: plan.board_elements.key_vocabulary, profile, homeworkMinutes: plan.homework?.minutes ?? null }),
        jsonSchema: MATERIAL_JSON_SCHEMA,
        zod: materialSchema,
        mockContext: { kind: input.kind, plan, topic: tc.topic || tc.chapter, board: tc.board, language: p.language },
        // deterministic repair: tags always carry the map's outcome codes; quiz answers snap to an option when close
        repair: (m) => ({
          ...m,
          tags: { ...m.tags, outcome_codes: [...new Set([...m.tags.outcome_codes, ...plan.objectives.flatMap((o) => o.outcome_codes)])], competencies: m.tags.competencies.length ? m.tags.competencies : plan.board_elements.competencies },
          items: m.items.map((it) => (it.type === 'mcq' && it.options.length && !it.options.includes(it.answer) ? { ...it, answer: it.options.find((o) => o.trim().toLowerCase() === it.answer.trim().toLowerCase()) ?? it.answer } : it)),
        }),
        validate: (m) => validateMaterial(input.kind, m, plan.objectives.length),
        linked: { type: 'lesson_plan', id: planId },
        logInput: { kind: input.kind, topic: tc.topic, board: tc.board, objectives: plan.objectives.length },
      }),
    );
    const m = gen.output;
    const alignment = alignmentCheck(plan.objectives, [...m.items, ...m.rubric.map((r) => ({ text: r.criterion, objective: r.objective }))]);
    const bloom = bloomBalance(materialBloomLevels(m), { higherMin: policy.bloom_higher_min });
    // question bank: drafts the school's exam setters can approve (same table the paper generator uses)
    const bankIds: string[] = [];
    if (input.link_to_bank && BANKABLE.includes(input.kind) && p.topic_id && p.programme_id && rank(ctx, 'question_papers', 'create') > 0) {
      for (const it of m.items) {
        if (it.type === 'oral' || it.type === 'task' || !it.answer.trim()) continue;
        await c.query('savepoint bankq');
        try {
          // same right the question bank screen asks for (question_papers.create, checked above); written as the system actor
          const row = await sys(() => insert<{ id: string }>(c, 'core.question_bank', {
            org_id: ctx.orgId,
            subject_id: p.subject_id,
            programme_id: p.programme_id,
            difficulty: it.bloom === 'remember' || it.bloom === 'understand' ? 'easy' : it.bloom === 'apply' ? 'medium' : 'hard',
            bloom: it.bloom,
            marks: it.marks,
            content: { text: it.text, options: it.options, answer: it.answer, topic_id: p.topic_id, question_type: it.type === 'mcq' ? 'mcq' : it.type === 'long' ? 'long' : 'short', competency: tc.competencies.length > 0, tags: ['lesson_material', input.kind], lesson_plan_id: planId },
            status: 'draft',
            source: 'ai',
          }));
          bankIds.push(row.id);
          await c.query('release savepoint bankq');
        } catch {
          await c.query('rollback to savepoint bankq');
        }
      }
    }
    const ex = await maybe<{ id: string; version: number }>(c, `select id, version from os.plan_materials where plan_id = $1 and kind = $2`, [planId, input.kind]);
    const row = { content: m, alignment, bloom, bank_question_ids: bankIds, ai_generation_id: gen.generationId, deleted_at: null };
    const saved = ex ? await sys(() => update<{ id: string; version: number }>(c, 'os.plan_materials', ex.id, { ...row, version: ex.version + 1 })) : await sys(() => insert<{ id: string; version: number }>(c, 'os.plan_materials', { org_id: p.org_id, branch_id: p.branch_id, plan_id: planId, kind: input.kind, ...row }));
    return { id: saved.id, kind: input.kind, version: saved.version, material: m, alignment, bloom, bank_question_ids: bankIds, credits: gen.credits };
  });
}

export async function listMaterials(ctx: Ctx, planId: string) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    // visible plan (own, reviewer, bank) or the covering teacher of an assigned substitution for it
    let visible = await maybe(c, `select 1 from os.lesson_plans where id = $1`, [planId]);
    if (!visible) visible = await maybe(c, `select 1 from os.substitutions where substitute_staff_id = $1 and cover_plan_id = $2 and status = 'assigned'`, [ctx.staffId, planId]);
    if (!visible) throw new NotFoundError();
    return sys(() => q(c, `select id, kind, content, version, alignment, bloom, bank_question_ids, updated_at from os.plan_materials where plan_id = $1 and deleted_at is null order by kind`, [planId]));
  });
}
