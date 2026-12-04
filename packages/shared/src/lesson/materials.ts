/**
 * Material generation from one plan (lesson planning specialty): worksheet (tiered), quiz, exit ticket, rubric,
 * homework, vocabulary list, board-work layout and discussion questions. Every item is tied to one of the plan's
 * objectives and carries a Bloom level, so the alignment check and the Bloom meter work on materials too. Also the
 * class profile (numbers only) and the grouping suggestion used for differentiation.
 *
 * `draftMaterial` is the deterministic builder the mock AI uses (development, tests, demos without Gemini); the real
 * model gets the same JSON schema (`MATERIAL_JSON_SCHEMA`).
 */
import { z } from 'zod';
import type { DailyPlan } from './plan';

export const MATERIAL_KINDS = ['worksheet', 'quiz', 'exit_ticket', 'rubric', 'homework', 'vocabulary', 'board_layout', 'discussion'] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];
const BLOOM = ['remember', 'understand', 'apply', 'analyse', 'evaluate', 'create'] as const;

export const materialItemSchema = z.object({
  text: z.string().min(1),
  answer: z.string().default(''),
  objective: z.number().int().min(0),
  bloom: z.enum(BLOOM),
  type: z.enum(['mcq', 'short', 'long', 'oral', 'task']).default('short'),
  options: z.array(z.string()).default([]),
  tier: z.enum(['support', 'core', 'extension', 'all']).default('all'),
  marks: z.number().min(0).default(1),
});
export type MaterialItem = z.infer<typeof materialItemSchema>;

export const materialSchema = z.object({
  title: z.string().min(1),
  instructions: z.string().default(''),
  minutes: z.number().int().min(0).default(0),
  items: z.array(materialItemSchema).default([]),
  rubric: z.array(z.object({ criterion: z.string(), objective: z.number().int().min(0), levels: z.array(z.string()).length(4) })).default([]),
  vocabulary: z.array(z.object({ term: z.string(), meaning: z.string(), example: z.string().default('') })).default([]),
  board: z.object({ left: z.array(z.string()), centre: z.array(z.string()), right: z.array(z.string()) }).nullable().default(null),
  tags: z
    .object({ competencies: z.array(z.string()).default([]), nep: z.array(z.string()).default([]), command_words: z.array(z.string()).default([]), assessment_objectives: z.array(z.string()).default([]), outcome_codes: z.array(z.string()).default([]) })
    .default({}),
});
export type Material = z.infer<typeof materialSchema>;

const arr = (items: Record<string, unknown>) => ({ type: 'array', items });
const str = { type: 'string' };
/** JSON schema for structured output (keywords Gemini's responseJsonSchema accepts). */
export const MATERIAL_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'instructions', 'minutes', 'items', 'rubric', 'vocabulary', 'board', 'tags'],
  properties: {
    title: str,
    instructions: str,
    minutes: { type: 'integer' },
    items: arr({
      type: 'object',
      additionalProperties: false,
      required: ['text', 'answer', 'objective', 'bloom', 'type', 'options', 'tier', 'marks'],
      properties: { text: str, answer: str, objective: { type: 'integer' }, bloom: { type: 'string', enum: [...BLOOM] }, type: { type: 'string', enum: ['mcq', 'short', 'long', 'oral', 'task'] }, options: arr(str), tier: { type: 'string', enum: ['support', 'core', 'extension', 'all'] }, marks: { type: 'number' } },
    }),
    rubric: arr({ type: 'object', additionalProperties: false, required: ['criterion', 'objective', 'levels'], properties: { criterion: str, objective: { type: 'integer' }, levels: arr(str) } }),
    vocabulary: arr({ type: 'object', additionalProperties: false, required: ['term', 'meaning', 'example'], properties: { term: str, meaning: str, example: str } }),
    board: { type: ['object', 'null'], additionalProperties: false, required: ['left', 'centre', 'right'], properties: { left: arr(str), centre: arr(str), right: arr(str) } },
    tags: {
      type: 'object',
      additionalProperties: false,
      required: ['competencies', 'nep', 'command_words', 'assessment_objectives', 'outcome_codes'],
      properties: { competencies: arr(str), nep: arr(str), command_words: arr(str), assessment_objectives: arr(str), outcome_codes: arr(str) },
    },
  },
};

/** Business checks on a generated material (regenerate when they fail). */
export function validateMaterial(kind: MaterialKind, m: Material, objectiveCount: number): string[] {
  const issues: string[] = [];
  if (m.items.some((i) => i.objective >= objectiveCount) || m.rubric.some((r) => r.objective >= objectiveCount)) issues.push('unknown_objective');
  const needsItems: MaterialKind[] = ['worksheet', 'quiz', 'exit_ticket', 'homework', 'discussion'];
  if (needsItems.includes(kind) && !m.items.length) issues.push('no_items');
  if (kind === 'worksheet' && !(['support', 'core', 'extension'] as const).every((t) => m.items.some((i) => i.tier === t))) issues.push('worksheet_not_tiered');
  if (kind === 'quiz' && m.items.some((i) => i.type === 'mcq' && (i.options.length < 2 || !i.options.includes(i.answer)))) issues.push('mcq_answer_not_in_options');
  if (kind === 'rubric' && !m.rubric.length) issues.push('no_rubric');
  if (kind === 'vocabulary' && !m.vocabulary.length) issues.push('no_vocabulary');
  if (kind === 'board_layout' && !m.board) issues.push('no_board');
  if (needsItems.includes(kind) && m.items.some((i) => i.type !== 'oral' && i.type !== 'task' && !i.answer.trim())) issues.push('answer_missing');
  return issues;
}

// ---------------------------------------------------------------- class profile and grouping (numbers only)
export const classProfileSchema = z.object({
  size: z.number().int().min(1).max(200),
  /** Ability mix as counts: working below, at and above the expected level. */
  below: z.number().int().min(0).max(200).default(0),
  at: z.number().int().min(0).max(200).default(0),
  above: z.number().int().min(0).max(200).default(0),
  /** Learners still building English (or the medium) and learners with special needs: counts only. */
  eal: z.number().int().min(0).max(200).default(0),
  sen: z.number().int().min(0).max(200).default(0),
  medium: z.enum(['en', 'hi', 'te']).default('en'),
  /** Language of the bilingual teacher notes, if wanted. */
  notes_language: z.enum(['hi', 'te']).nullable().default(null),
  resources: z.array(z.string().max(40)).max(10).default([]),
});
export type ClassProfile = z.infer<typeof classProfileSchema>;

export interface GroupSuggestion {
  key: 'support' | 'core' | 'extension';
  size: number;
  groups: number;
}

/** Support / core / extension groups of 3-6 from the ability counts (or a 25/50/25 split when counts are missing). */
export function groupingSuggestion(p: ClassProfile): GroupSuggestion[] {
  const known = p.below + p.at + p.above;
  const n = p.size;
  const split = known > 0 ? [p.below, p.at, p.above].map((x) => Math.round((x / known) * n)) : [Math.round(n * 0.25), n - 2 * Math.round(n * 0.25), Math.round(n * 0.25)];
  split[1] = n - split[0]! - split[2]!;
  const keys = ['support', 'core', 'extension'] as const;
  return keys.map((key, k) => {
    const size = Math.max(0, split[k]!);
    const per = key === 'support' ? 4 : 5;
    return { key, size, groups: size ? Math.max(1, Math.round(size / per)) : 0 };
  });
}

/** The class profile as the AI sees it: numbers and language only. */
export function profileForPrompt(p: ClassProfile): string {
  const lang = { en: 'English', hi: 'Hindi', te: 'Telugu' }[p.medium];
  return [
    `${p.size} students; ability mix (counts): ${p.below} below, ${p.at} at, ${p.above} above the expected level`,
    p.eal ? `${p.eal} still building ${lang} as the language of instruction` : '',
    p.sen ? `${p.sen} with special educational needs (no details)` : '',
    `medium of instruction: ${lang}`,
    p.notes_language ? `add bilingual teacher notes in ${p.notes_language === 'hi' ? 'Hindi' : 'Telugu'}` : '',
    p.resources.length ? `resources: ${p.resources.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

// ---------------------------------------------------------------- deterministic drafts (mock AI)
const CMD = ['State', 'Describe', 'Explain', 'Apply', 'Compare', 'Evaluate'];
const VERB: Record<string, string> = { remember: 'State', understand: 'Explain', apply: 'Use', analyse: 'Compare', evaluate: 'Justify', create: 'Design' };

/**
 * A complete, print-ready material from the plan alone. Questions are built from the objectives (one or more per
 * objective, Bloom level of the objective), so alignment is exact. Language follows the plan where it matters.
 */
export function draftMaterial(kind: MaterialKind, plan: Pick<DailyPlan, 'objectives' | 'board_elements' | 'board_work' | 'exit_ticket' | 'homework'>, ctx: { topic: string; board?: string; language?: string }): Material {
  const objs = plan.objectives.length ? plan.objectives : [{ text: ctx.topic, bloom: 'understand' as const, outcome_codes: [] }];
  const topic = ctx.topic;
  const item = (k: number, bloom: string, tier: MaterialItem['tier'], type: MaterialItem['type'] = 'short', marks = 1): MaterialItem => {
    const o = objs[k % objs.length]!;
    const b = (BLOOM as readonly string[]).includes(bloom) ? (bloom as MaterialItem['bloom']) : 'apply';
    return { text: `${VERB[b] ?? 'Explain'}: ${o.text.charAt(0).toLowerCase()}${o.text.slice(1)}${type === 'long' ? ` Give an example from daily life in India.` : ''}`, answer: `Key points: ${o.text}`, objective: k % objs.length, bloom: b, type, options: [], tier, marks };
  };
  const tags = {
    competencies: plan.board_elements.competencies ?? [],
    nep: plan.board_elements.nep_elements ?? [],
    command_words: plan.board_elements.command_words ?? (ctx.board === 'CAMBRIDGE' ? CMD.slice(0, 3) : []),
    assessment_objectives: plan.board_elements.assessment_objectives ?? [],
    outcome_codes: [...new Set(objs.flatMap((o) => o.outcome_codes))],
  };
  const base = { instructions: '', minutes: 0, items: [] as MaterialItem[], rubric: [] as Material['rubric'], vocabulary: [] as Material['vocabulary'], board: null as Material['board'], tags };
  switch (kind) {
    case 'worksheet':
      return { ...base, title: `Worksheet: ${topic}`, instructions: 'Section A for everyone to start with; then Section B; Section C is the challenge.', minutes: 25, items: [item(0, 'remember', 'support'), item(1, 'understand', 'support'), item(0, 'apply', 'core', 'short', 2), item(1, objs[1]?.bloom ?? 'apply', 'core', 'short', 2), item(2, 'analyse', 'extension', 'long', 4), item(0, 'create', 'extension', 'long', 4)] };
    case 'quiz': {
      const items = objs.slice(0, 5).map((o, k) => {
        const right = `${o.text}`;
        return { text: `Which statement is correct about ${topic}?`, answer: right, objective: k, bloom: 'understand' as const, type: 'mcq' as const, options: [right, `${topic} has no link to daily life`, `${topic} only applies in a laboratory`, 'None of these'], tier: 'all' as const, marks: 1 };
      });
      return { ...base, title: `Quiz: ${topic}`, instructions: 'Choose one answer for each question.', minutes: 10, items: [...items, item(0, 'apply', 'all', 'short', 2)] };
    }
    case 'exit_ticket':
      return { ...base, title: `Exit ticket: ${topic}`, instructions: 'Answer before you leave. 3 minutes.', minutes: 3, items: objs.slice(0, 3).map((o, k) => ({ ...item(k, o.bloom, 'all'), text: plan.exit_ticket[k]?.question ?? item(k, o.bloom, 'all').text, answer: plan.exit_ticket[k]?.answer || `Key points: ${o.text}` })) };
    case 'homework':
      return { ...base, title: `Homework: ${topic}`, instructions: plan.homework?.description ?? 'Answer in your notebook.', minutes: plan.homework?.minutes ?? 15, items: [item(0, 'apply', 'all'), item(1, 'apply', 'all'), item(2, 'analyse', 'all', 'long', 3)] };
    case 'rubric':
      return { ...base, title: `Rubric: ${topic}`, instructions: '4 = exceeds, 3 = meets, 2 = approaching, 1 = beginning.', rubric: objs.map((o, k) => ({ criterion: o.text, objective: k, levels: ['Beginning: needs full support', 'Approaching: partly correct with prompts', 'Meets: correct and explained', 'Exceeds: correct, explained and applied to a new case'] })) };
    case 'vocabulary': {
      const terms = [...new Set([...(plan.board_elements.key_vocabulary ?? []), ...topic.split(/[\s:–,-]+/).filter((w) => w.length > 4)])].slice(0, 8);
      return { ...base, title: `Key words: ${topic}`, instructions: 'Learn the meaning and use each word in a sentence.', vocabulary: terms.map((t) => ({ term: t, meaning: `Meaning of "${t}" as used in ${topic}`, example: `A sentence using "${t}" in context.` })) };
    }
    case 'board_layout':
      return { ...base, title: `Board plan: ${topic}`, board: { left: ['Date and topic', ...objs.map((o, k) => `LO${k + 1}: ${o.text}`)], centre: [plan.board_work || `${topic}: worked example`, 'Step 1 → Step 2 → Step 3'], right: ['Key words', ...(plan.board_elements.key_vocabulary ?? []).slice(0, 5), 'Homework'] } };
    case 'discussion':
      return { ...base, title: `Discussion: ${topic}`, instructions: 'Think (1 min), pair (2 min), share (whole class).', minutes: 10, items: objs.map((o, k) => ({ ...item(k, k === 0 ? 'analyse' : 'evaluate', 'all', 'oral'), text: `Why does it matter that we can ${o.text.charAt(0).toLowerCase()}${o.text.slice(1)}? Where would you use it?`, answer: '' })) };
  }
}

/** Bloom levels of a material's items (for the balance meter). */
export const materialBloomLevels = (m: Material) => m.items.map((i) => i.bloom);
