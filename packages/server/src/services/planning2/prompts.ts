/**
 * Structured prompts and JSON schemas of the lesson planning specialty (PRD 6.1 generation pipeline, stronger).
 * Every section of the prompt is built from data the school owns: the curriculum map (outcomes, competencies, Cambridge
 * objectives / command words / assessment objectives), the board, the class profile (numbers only), the pacing context
 * and the reflection signal. Nothing in here may carry a person: callers pass class-level data only and the AI pipeline
 * (services/ai.ts generate) refuses phone numbers and e-mail addresses on top.
 */
import { MATERIAL_JSON_SCHEMA, profileForPrompt, signalForPrompt, type ClassProfile, type MaterialKind, type ReflectionSignal } from '@autoed/shared';

const LANG: Record<string, string> = { en: 'English', hi: 'Hindi', te: 'Telugu' };
const s = { type: 'string' };
const arr = (items: Record<string, unknown>) => ({ type: 'array', items });

export const CAMBRIDGE_COMMAND_WORDS = ['State', 'Identify', 'Describe', 'Explain', 'Calculate', 'Compare', 'Suggest', 'Evaluate', 'Justify', 'Predict'];
export const NEP_ELEMENTS = ['Experiential learning', 'Art integration', 'Sports integration', 'Life skills', 'Toy-based pedagogy', 'Storytelling'];

export interface TopicCtx {
  topic: string;
  chapter: string;
  subject: string;
  stage: string;
  board: string;
  language: string;
  outcomes: { code: string; text: string }[];
  competencies: string[];
}

/** Daily plan (v2) system prompt: the board's rules, quality rules, the reflection loop and the privacy rule. */
export function planSystemV2(board: string, language: string): string {
  return [
    'You are an expert instructional designer writing ONE daily lesson plan for a teacher in an Indian K-12 school.',
    board === 'CBSE'
      ? `Board: CBSE (NCERT-aligned, NEP 2020). Tag CBSE competencies from the list given. Add NEP 2020 elements only where they fit naturally, chosen from: ${NEP_ELEMENTS.join(', ')}. Include at least one competency-based question.`
      : `Board: Cambridge. Use the learning objective codes given, write success criteria as "I can ...", list key vocabulary, tag assessment objectives (AO1 knowledge and understanding, AO2 application, AO3 analysis / evaluation) and use Cambridge command words (${CAMBRIDGE_COMMAND_WORDS.join(', ')}) in questions; put the command words used in board_elements.command_words.`,
    'Rules:',
    '1. Every objective has a Bloom level and lists the outcome codes it serves, chosen ONLY from the codes provided. Keep at least one higher-order (analyse / evaluate / create) objective or question.',
    '2. Every objective is assessed: each exit-ticket item and question lists the objective indexes (0-based) it checks in "objectives".',
    '3. Lesson-flow minutes add up EXACTLY to the total minutes given. Opening, teaching, guided practice, independent practice, closure.',
    '4. If a reflection signal is given, the opening phase starts with that warm-up (reteach the weak point, or retrieval practice) and warm_up describes it.',
    '5. Differentiation follows the class profile: support / core / extension activities, groups with sizes from the counts given, short EAL and SEN notes when counts are above zero. Never invent or mention student names.',
    '6. If bilingual notes are asked for, give 2-4 short teacher notes in that language in "bilingual".',
    '7. Original text only; never reproduce textbook passages. Indian everyday contexts for examples. LaTeX between $...$ for notation.',
    '8. Leave "reflection" empty: the teacher fills it after class.',
    `Write the plan in ${LANG[language] ?? 'English'}.`,
  ].join('\n');
}

export function planPromptV2(i: {
  tc: TopicCtx;
  total: number;
  periodCount: number;
  periodMinutes: number;
  model: string;
  resources: string[];
  profile: ClassProfile;
  groups: { key: string; size: number; groups: number }[];
  signal: ReflectionSignal | null;
  pacing: string | null;
  unitSummary: string | null;
  passages: string[];
  mandatory: string[];
  notes: string | null;
  bloomHigherMin: number;
}): string {
  const cam = i.tc.board !== 'CBSE';
  return [
    `## Context\nSubject: ${i.tc.subject} (${i.tc.board}, ${i.tc.stage})\nChapter: ${i.tc.chapter}\nTopic: ${i.tc.topic}`,
    `## Curriculum (from the school's curriculum map)\n${cam ? 'Learning objectives' : 'Learning outcomes'} (code: text):\n${i.tc.outcomes.map((o) => `- ${o.code}: ${o.text}`).join('\n') || '- (none listed)'}${i.tc.competencies.length ? `\n${cam ? 'Thinking and working' : 'CBSE competencies'}: ${i.tc.competencies.join('; ')}` : ''}`,
    `## Time\n${i.periodCount} x ${i.periodMinutes} minutes = ${i.total} minutes total. Teaching model: ${i.model}. Resources: ${i.resources.join(', ') || 'none'}.`,
    `## Class profile (numbers only)\n${profileForPrompt(i.profile)}\nSuggested groups: ${i.groups.map((g) => `${g.key} ${g.size} students in ${g.groups} group(s)`).join('; ')}`,
    i.signal && i.signal.warmUp !== 'none' ? `## Reflection signal (class level)\n${signalForPrompt(i.signal)}` : '',
    i.pacing ? `## Pacing\n${i.pacing}` : '',
    i.unitSummary ? `## Unit plan\n${i.unitSummary}` : '',
    i.passages.length ? `## Notes from the school's own materials\n${i.passages.map((p) => `- ${p}`).join('\n')}` : '',
    `## Quality bar\nAt least ${i.bloomHigherMin}% of objectives and questions at analyse / evaluate / create. Every objective assessed in the exit ticket or questions.`,
    `## Template sections required\n${i.mandatory.join(', ')}`,
    i.notes ? `## Teacher notes\n${i.notes}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

const objList = (extra: Record<string, unknown> = {}) => ({ type: 'array', items: { type: 'integer' }, ...extra });

/** Daily plan v2 JSON schema: the v1 plan plus alignment, grouping, warm-up, bilingual notes and curriculum tags. */
export const PLAN_V2_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['objectives', 'board_elements', 'prior_knowledge', 'materials', 'flow', 'differentiation', 'questions', 'exit_ticket', 'homework', 'links', 'board_work', 'reflection'],
  properties: {
    objectives: arr({ type: 'object', additionalProperties: false, required: ['text', 'bloom', 'outcome_codes'], properties: { text: s, bloom: { type: 'string', enum: ['remember', 'understand', 'apply', 'analyse', 'evaluate', 'create'] }, outcome_codes: arr(s) } }),
    board_elements: {
      type: 'object',
      additionalProperties: false,
      required: ['competencies', 'nep_elements', 'key_vocabulary', 'success_criteria', 'assessment_objectives', 'command_words', 'learning_objective_codes'],
      properties: { competencies: arr(s), nep_elements: arr(s), key_vocabulary: arr(s), success_criteria: arr(s), assessment_objectives: arr(s), command_words: arr(s), learning_objective_codes: arr(s) },
    },
    prior_knowledge: arr(s),
    materials: arr(s),
    flow: arr({ type: 'object', additionalProperties: false, required: ['phase', 'minutes', 'teacher_activity', 'student_activity'], properties: { phase: { type: 'string', enum: ['opening', 'teaching', 'guided_practice', 'independent_practice', 'closure'] }, minutes: { type: 'integer' }, teacher_activity: s, student_activity: s } }),
    differentiation: {
      type: 'object',
      additionalProperties: false,
      required: ['support', 'core', 'extension', 'groups'],
      properties: { support: s, core: s, extension: s, groups: arr({ type: 'object', additionalProperties: false, required: ['key', 'size', 'activity'], properties: { key: { type: 'string', enum: ['support', 'core', 'extension'] }, size: { type: 'integer' }, activity: s } }), eal: s, sen: s },
    },
    questions: arr({ type: 'object', additionalProperties: false, required: ['text', 'level', 'competency', 'bloom', 'objectives'], properties: { text: s, level: { type: 'string', enum: ['lower', 'higher'] }, competency: { type: 'boolean' }, bloom: { type: 'string', enum: ['remember', 'understand', 'apply', 'analyse', 'evaluate', 'create'] }, objectives: objList() } }),
    exit_ticket: arr({ type: 'object', additionalProperties: false, required: ['question', 'answer', 'objectives'], properties: { question: s, answer: s, objectives: objList() } }),
    homework: { type: 'object', additionalProperties: false, required: ['description', 'minutes'], properties: { description: s, minutes: { type: 'integer' } } },
    links: arr(s),
    board_work: s,
    bilingual: { type: 'object', additionalProperties: false, required: ['language', 'notes'], properties: { language: { type: 'string', enum: ['hi', 'te'] }, notes: arr(s) } },
    warm_up: { type: 'object', additionalProperties: false, required: ['kind', 'minutes', 'activity', 'because'], properties: { kind: { type: 'string', enum: ['reteach', 'retrieval'] }, minutes: { type: 'integer' }, activity: s, because: s } },
    reflection: s,
  },
};

const MATERIAL_BRIEF: Record<MaterialKind, string> = {
  worksheet: 'a TIERED worksheet: section A support items (tier "support"), section B core items ("core"), section C extension items ("extension"); answers for every item; marks',
  quiz: 'a 6-8 item quiz, mostly multiple choice (4 options, the answer is exactly one of the options) plus one short-answer item',
  exit_ticket: 'a 3-item exit ticket, 3 minutes, one item per objective where possible, with answers',
  rubric: 'an assessment rubric: one criterion per objective, exactly 4 level descriptors each (beginning, approaching, meets, exceeds)',
  homework: 'a homework sheet with an estimated time in minutes, 3-5 items with answers (answers are for the teacher)',
  vocabulary: 'a key vocabulary list (6-10 terms) with a student-friendly meaning and an example sentence each',
  board_layout: 'a board-work layout in three columns: left (date, objectives), centre (worked example, steps, diagram notes), right (key words, homework)',
  discussion: 'discussion questions for think-pair-share (oral items, higher-order, no answers needed)',
};

export function materialSystem(board: string, language: string): string {
  return [
    'You write classroom materials for one lesson plan in an Indian K-12 school.',
    'Every item names the objective it assesses ("objective": 0-based index of the plan objectives) and its Bloom level. Every objective should be assessed by at least one item.',
    board === 'CBSE' ? 'CBSE: tag competencies and NEP elements in "tags" where they fit; include a competency-based item.' : 'Cambridge: use command words in item stems and tag them in tags.command_words; tag assessment objectives (AO1, AO2, AO3).',
    'Original text only, Indian everyday contexts, LaTeX between $...$ for notation. Never mention student names.',
    `Write in ${LANG[language] ?? 'English'}.`,
  ].join('\n');
}

export function materialPrompt(kind: MaterialKind, i: { tc: TopicCtx; objectives: { text: string; bloom: string; outcome_codes: string[] }[]; vocabulary: string[]; profile: ClassProfile | null; homeworkMinutes?: number | null }): string {
  return [
    `Make ${MATERIAL_BRIEF[kind]}.`,
    `Subject: ${i.tc.subject} (${i.tc.board}, ${i.tc.stage}). Chapter: ${i.tc.chapter}. Topic: ${i.tc.topic}.`,
    `Plan objectives (index: Bloom: text [outcome codes]):\n${i.objectives.map((o, k) => `${k}: ${o.bloom}: ${o.text} [${o.outcome_codes.join(', ')}]`).join('\n')}`,
    i.tc.competencies.length ? `Competencies: ${i.tc.competencies.join('; ')}` : '',
    i.vocabulary.length ? `Key vocabulary of the plan: ${i.vocabulary.join(', ')}` : '',
    i.profile ? `Class profile: ${profileForPrompt(i.profile)}` : '',
    i.homeworkMinutes ? `Homework time budget: ${i.homeworkMinutes} minutes.` : '',
    'Fill unused parts with empty arrays (and board null unless asked).',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export { MATERIAL_JSON_SCHEMA };

/** Cover lesson for a substitute (when the period has no plan): self-contained, from the unit, no preparation. */
export const COVER_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'steps', 'questions', 'materials', 'if_time'],
  properties: {
    title: s,
    summary: s,
    steps: arr({ type: 'object', additionalProperties: false, required: ['minutes', 'do'], properties: { minutes: { type: 'integer' }, do: s } }),
    questions: arr({ type: 'object', additionalProperties: false, required: ['question', 'answer'], properties: { question: s, answer: s } }),
    materials: arr(s),
    if_time: s,
  },
};

export function coverSystem(language: string): string {
  return [
    'You write one-period COVER lessons a substitute teacher (possibly not a subject specialist) can run with no preparation.',
    'Revise and practise what the class already studied in the unit; never start a new topic. Steps add up exactly to the minutes given.',
    'Give 5 questions with answers. Only paper, pen and the board are assumed. Never mention student names.',
    `Write in ${LANG[language] ?? 'English'}.`,
  ].join('\n');
}

export function coverPrompt(i: { subject: string; stage: string; chapter: string | null; topics: string[]; minutes: number }): string {
  return `Subject: ${i.subject} (${i.stage}). Unit / chapter: ${i.chapter ?? 'recent work'}. Topics studied recently: ${i.topics.join('; ') || 'revision of recent work'}. Period length: ${i.minutes} minutes.`;
}

/** Catch-up narrative: explains the chosen option in plain words for the teacher and the HOD. */
export const CATCHUP_JSON_SCHEMA: Record<string, unknown> = { type: 'object', additionalProperties: false, required: ['summary', 'steps'], properties: { summary: s, steps: arr(s) } };
