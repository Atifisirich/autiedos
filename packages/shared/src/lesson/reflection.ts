/**
 * Teach -> reflect -> adapt (lesson planning specialty). After a lesson the teacher records a 20-second class-level
 * reflection on the phone: how the timing went, what to reteach and the exit-ticket result as % correct per question.
 * Never student names: only class-level numbers and short notes (the server runs the privacy filter on the notes).
 * The next plan for the same section and subject receives the signal and opens with a targeted warm-up.
 */
import { z } from 'zod';
import type { DailyPlan } from './plan';
import { fixTimings } from './plan';

export const REFLECTION_PACES = ['as_planned', 'ran_over', 'ran_short'] as const;
export type ReflectionPace = (typeof REFLECTION_PACES)[number];

export const lessonReflectionSchema = z.object({
  plan_id: z.string().uuid().nullable().optional(),
  section_id: z.string().uuid(),
  subject_id: z.string().uuid(),
  topic_id: z.string().uuid().nullable().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  period_seq: z.number().int().min(1).max(20).nullable().optional(),
  pace: z.enum(REFLECTION_PACES),
  minutes_delta: z.number().int().min(-60).max(60).default(0),
  reteach: z.array(z.string().trim().min(1).max(120)).max(5).default([]),
  exit_results: z.array(z.object({ question: z.number().int().min(0).max(20), pct_correct: z.number().int().min(0).max(100) })).max(10).default([]),
  understood_pct: z.number().int().min(0).max(100).nullable().optional(),
  what_worked: z.string().trim().max(300).nullable().optional(),
  client_id: z.string().max(80).optional(),
});
export type LessonReflectionInput = z.infer<typeof lessonReflectionSchema>;

export interface ReflectionRow {
  date: string;
  pace: ReflectionPace;
  minutes_delta: number;
  reteach: string[];
  exit_results: { question: number; pct_correct: number }[];
  understood_pct: number | null;
  /** exit-ticket questions of the plan the reflection was about (to name weak questions) */
  questions?: string[];
  topic?: string | null;
}

export interface ReflectionSignal {
  lessons: number;
  /** Notes to reteach, newest first, de-duplicated. */
  reteach: string[];
  /** Exit-ticket questions below the threshold. */
  weak: { question: string; pct: number }[];
  avgCorrect: number | null;
  /** Typical timing drift in minutes (+ = lessons run over). */
  minutesDrift: number;
  pace: ReflectionPace | null;
  warmUp: 'reteach' | 'retrieval' | 'none';
  lastTopic: string | null;
}

/** Signal from the latest reflections of one section-subject (newest first). */
export function reflectionSignal(rows: ReflectionRow[], opts: { lowPct?: number; window?: number } = {}): ReflectionSignal {
  const low = opts.lowPct ?? 60;
  const recent = [...rows].sort((a, b) => b.date.localeCompare(a.date)).slice(0, opts.window ?? 3);
  const reteach = [...new Set(recent.flatMap((r) => r.reteach.map((x) => x.trim())).filter(Boolean))].slice(0, 5);
  const weak: ReflectionSignal['weak'] = [];
  const pcts: number[] = [];
  for (const r of recent) {
    for (const e of r.exit_results) {
      pcts.push(e.pct_correct);
      if (e.pct_correct < low) weak.push({ question: r.questions?.[e.question] ?? `Q${e.question + 1}`, pct: e.pct_correct });
    }
    if (r.understood_pct != null && !r.exit_results.length) pcts.push(r.understood_pct);
  }
  const avgCorrect = pcts.length ? Math.round(pcts.reduce((s, x) => s + x, 0) / pcts.length) : null;
  const drift = recent.length ? Math.round(recent.reduce((s, r) => s + (r.pace === 'ran_over' ? Math.abs(r.minutes_delta || 5) : r.pace === 'ran_short' ? -Math.abs(r.minutes_delta || 5) : 0), 0) / recent.length) : 0;
  const last = recent[0];
  const warmUp = !recent.length ? 'none' : reteach.length || weak.length || (avgCorrect != null && avgCorrect < low) ? 'reteach' : 'retrieval';
  return { lessons: recent.length, reteach, weak: weak.sort((a, b) => a.pct - b.pct).slice(0, 3), avgCorrect, minutesDrift: drift, pace: last?.pace ?? null, warmUp, lastTopic: last?.topic ?? null };
}

/** Plain-text summary of the signal for the AI prompt (class-level only). */
export function signalForPrompt(s: ReflectionSignal): string {
  if (s.warmUp === 'none') return '';
  return [
    `Last ${s.lessons} lesson(s) of this class:`,
    s.lastTopic ? `- last topic: ${s.lastTopic}` : '',
    s.avgCorrect != null ? `- exit tickets: ${s.avgCorrect}% correct on average` : '',
    ...s.weak.map((w) => `- weak: "${w.question}" only ${w.pct}% correct`),
    ...s.reteach.map((r) => `- teacher wants to reteach: ${r}`),
    s.minutesDrift > 0 ? `- lessons ran over by about ${s.minutesDrift} min: keep activities tighter` : s.minutesDrift < 0 ? `- lessons ran short by about ${-s.minutesDrift} min: add practice` : '',
    s.warmUp === 'reteach' ? 'Open with a short targeted reteach warm-up on the weak points above.' : 'Open with a short retrieval-practice warm-up on the last topic.',
  ]
    .filter(Boolean)
    .join('\n');
}

const WARM = {
  en: {
    reteach: (what: string) => `Reteach warm-up: quick re-explanation and two practice items on ${what}`,
    retrieval: (what: string) => `Retrieval warm-up: three quick recall questions on ${what}, answered without notes`,
    students: 'Answer on mini whiteboards or in notebooks; show answers together',
    because: (s: ReflectionSignal) => (s.avgCorrect != null ? `Last exit ticket: ${s.avgCorrect}% correct` : 'From the last reflection'),
  },
  hi: {
    reteach: (what: string) => `पुनः शिक्षण वार्म-अप: ${what} को फिर से संक्षेप में समझाएँ और दो अभ्यास प्रश्न दें`,
    retrieval: (what: string) => `स्मरण वार्म-अप: ${what} पर बिना नोट्स के तीन त्वरित प्रश्न`,
    students: 'कॉपी में उत्तर लिखें और साथ में दिखाएँ',
    because: (s: ReflectionSignal) => (s.avgCorrect != null ? `पिछला निकास प्रश्न: ${s.avgCorrect}% सही` : 'पिछले चिंतन से'),
  },
  te: {
    reteach: (what: string) => `పునర్బోధన వార్మ్-అప్: ${what}ను మళ్లీ క్లుప్తంగా వివరించి రెండు అభ్యాస ప్రశ్నలు ఇవ్వండి`,
    retrieval: (what: string) => `జ్ఞాపకం వార్మ్-అప్: ${what}పై నోట్స్ లేకుండా మూడు త్వరిత ప్రశ్నలు`,
    students: 'నోట్‌బుక్‌లో సమాధానాలు రాసి కలిసి చూపించండి',
    because: (s: ReflectionSignal) => (s.avgCorrect != null ? `గత ఎగ్జిట్ టికెట్: ${s.avgCorrect}% సరైనవి` : 'గత ప్రతిబింబం నుండి'),
  },
};

/**
 * Makes sure the plan opens with the targeted warm-up the signal asks for (deterministic repair after the AI call; the
 * mock uses it directly). The warm-up takes minutes from the longest phase so the total stays exact.
 */
export function applyWarmUp(plan: DailyPlan, s: ReflectionSignal, totalMinutes: number, language: string = 'en'): DailyPlan {
  if (s.warmUp === 'none') return plan;
  const L = WARM[(language === 'hi' || language === 'te' ? language : 'en') as 'en'];
  const what = s.weak[0]?.question ?? s.reteach[0] ?? s.lastTopic ?? '';
  const minutes = Math.max(3, Math.min(8, Math.round(totalMinutes * 0.12)));
  const activity = s.warmUp === 'reteach' ? L.reteach(what) : L.retrieval(what);
  const flow = plan.flow.map((f) => ({ ...f }));
  const hasWarm = plan.warm_up && flow[0]?.phase === 'opening' && flow[0].teacher_activity.startsWith(plan.warm_up.activity.slice(0, 12));
  if (!hasWarm) {
    if (flow[0]?.phase === 'opening') flow[0] = { ...flow[0], teacher_activity: `${activity}. ${flow[0].teacher_activity}`, minutes: flow[0].minutes + minutes, student_activity: `${L.students}. ${flow[0].student_activity}` };
    else flow.unshift({ phase: 'opening', minutes, teacher_activity: activity, student_activity: L.students });
  }
  // take the added minutes back from the longest non-opening phase
  let over = flow.reduce((x, f) => x + f.minutes, 0) - totalMinutes;
  while (over > 0) {
    const idx = flow.reduce((best, f, i) => (i > 0 && f.minutes > (flow[best]?.minutes ?? 0) ? i : best), flow.length > 1 ? 1 : 0);
    const take = Math.min(over, Math.max(0, flow[idx]!.minutes - 2));
    if (!take) break;
    flow[idx]!.minutes -= take;
    over -= take;
  }
  return fixTimings({ ...plan, flow, warm_up: plan.warm_up ?? { kind: s.warmUp, minutes, activity, because: L.because(s) } }, totalMinutes);
}
