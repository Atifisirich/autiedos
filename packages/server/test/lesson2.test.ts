/**
 * Lesson planning specialty (docs/lesson-planning-specialty.md) against the seeded demo database (real Postgres),
 * through the same API the web and mobile apps call, with the mock AI recording what would be sent to Gemini:
 *  - pacing guide on the real calendar, coverage forecast, slip alert, catch-up options;
 *  - teach -> reflect -> adapt: a reflection logs the class and the next plan opens with the reteach warm-up;
 *  - materials from one plan (mock), quality / Bloom / alignment insights, question bank link;
 *  - substitute-ready: assignment -> cover lesson (no plan) / the teacher's plan -> phone view -> "delivered" back;
 *  - review comments, quality score, bank feedback and copy-forward; the planning policy through the AI designer;
 *  - org isolation, and no personal data reaches the AI provider.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, isoWeekday, toLocal } from '@autoed/shared';
import { dispatch, type ApiResponse } from '../src/api';
import { asOwner, asSystem, closePool, maybe, one, q } from '../src/db';
import { setAiProvider, type AiRequest } from '../src/adapters/ai';
import { mockGenerate } from '../src/adapters/mockAi';
import { seedDemo } from '../src/seed/demo';
import { pacingRefreshSweep } from '../src/services/planning2/pacing';
import { reviewSlaSweep } from '../src/services/planning2/review';
import { tick } from '../src/scheduler';

const tokens: Record<string, string> = {};
async function login(email: string): Promise<string> {
  if (tokens[email]) return tokens[email]!;
  const r = await dispatch({ method: 'POST', path: '/auth/dev-login', query: {}, headers: {}, body: { email }, ip: `lesson2-${email}` });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  tokens[email] = (r.json as { token: string }).token;
  return tokens[email]!;
}
async function call(email: string, method: string, path: string, body?: unknown, query: Record<string, string> = {}): Promise<ApiResponse & { json: any }> {
  const token = await login(email);
  return (await dispatch({ method, path, query, headers: { authorization: `Bearer ${token}` }, body: body ?? {}, ip: '127.0.0.1' })) as ApiResponse & { json: any };
}
async function ok(email: string, method: string, path: string, body?: unknown, query: Record<string, string> = {}) {
  const r = await call(email, method, path, body, query);
  expect(r.status, `${method} ${path} -> ${JSON.stringify(r.json)}`).toBe(200);
  return r.json;
}

const TEACHER = 'deepa.teacher9@demo.school';
const COORD = 'coordinator@demo.school';
const SCI_HOD = 'priya.hod6@demo.school';
const CHAIRMAN = 'chairman@demo.school';
const OTHER = 'chairman@hillview.school';
const today = toLocal(new Date()).date;

const seen: AiRequest[] = [];
let demoOrg = '';
let ids: { sec: string; subj: string; topic: string; topic2: string; branch: string; teacher: string; studentName: string; studentFirst: string };

beforeAll(async () => {
  demoOrg = (await asOwner((c) => one<{ id: string }>(c, `select id from core.organizations where slug = 'demo'`))).id;
  // The inbox hides notifications held for quiet hours (20:00-06:30 branch time): switch them off so
  // this file gives the same result at any time of day.
  await asOwner((c) => c.query(`update core.branches set settings = jsonb_set(coalesce(settings, '{}'), '{quiet_hours}', '{"start":"00:00","end":"00:00"}') where org_id = $1`, [demoOrg]));
  if (!(await asOwner((c) => maybe(c, `select 1 from core.organizations where slug = 'hillview'`)))) await seedDemo({ slug: 'hillview', name: 'Hillview School', domain: 'hillview.school', phonePrefix: '+9191200' });
  ids = await asOwner(async (c) => {
    const sec = await one<{ id: string; branch_id: string }>(c, `select se.id, cl.branch_id from core.sections se join core.programmes cl on cl.id = se.programme_id where cl.name = 'Class 10' and se.name = 'A' and se.org_id = $1`, [demoOrg]);
    const subj = await one<{ id: string }>(c, `select id from core.subjects where code = 'SCI' and branch_id = $1`, [sec.branch_id]);
    const topics = await q<{ id: string }>(c, `select t.id from os.curriculum_topics t join os.curriculum_units u on u.id = t.unit_id join os.curriculum_subjects cs on cs.id = u.subject_id join os.curriculum_boards b on b.id = cs.board_id where b.org_id is null and b.key = 'CBSE' and cs.grade_level = 10 and cs.name = 'Science' and t.kind = 'topic' order by u.seq, t.seq limit 2`);
    const teacher = await one<{ id: string }>(c, `select s.id from core.staff s join auth.users u on u.id = s.user_id where u.email = $1`, [TEACHER]);
    const st = await one<{ full_name: string; first_name: string }>(c, `select full_name, first_name from core.students where org_id = $1 and length(first_name) >= 4 order by full_name limit 1`, [demoOrg]);
    return { sec: sec.id, subj: subj.id, topic: topics[0]!.id, topic2: topics[1]!.id, branch: sec.branch_id, teacher: teacher.id, studentName: st.full_name, studentFirst: st.first_name };
  });
  setAiProvider({
    name: 'mock',
    async generate(req) {
      seen.push(req);
      return { output: mockGenerate(req.action, req.mockContext ?? {}), model: 'mock', provider: 'mock', inputTokens: 100, outputTokens: 50, providerCost: 0 };
    },
  });
}, 600000);

afterAll(async () => {
  setAiProvider(null);
  await closePool();
});

describe('pacing engine and coverage forecast', () => {
  it('builds a pacing guide on the real calendar and forecasts coverage', async () => {
    const r = await ok(TEACHER, 'GET', '/planning/pacing', undefined, { section_id: ids.sec, subject_id: ids.subj });
    const g = r.guide;
    expect(g.items.length).toBeGreaterThan(5);
    expect(g.items[0].start).toBeTruthy();
    // dates follow the calendar: chapters in order, never on a holiday or an exam day
    for (let k = 1; k < g.items.length; k++) if (g.items[k].start && g.items[k - 1].end) expect(g.items[k].start >= g.items[k - 1].end).toBe(true);
    const exams = g.calendar.exams as { name: string; start: string; end: string }[];
    expect(exams.some((e) => e.name.includes('Term 2'))).toBe(true);
    for (const it of g.items) for (const e of exams) if (it.start && it.end) expect(it.start >= e.start && it.start <= e.end).toBe(false);
    expect(g.calendar.lost.exam).toBeGreaterThan(0);
    const f = g.forecast;
    expect(['on_track', 'at_risk', 'critical']).toContain(f.status);
    expect(typeof f.teachingDaysBehind).toBe('number');
    expect(f.taught).toBeGreaterThan(0); // the seeded class logs count
    expect(f.chapters.length).toBe(g.items.length);
  });

  it('a teacher cannot read the pacing of a class that is not hers; the coordinator sees the branch', async () => {
    const other = await asOwner((c) => one<{ section_id: string; subject_id: string }>(c, `select ta.section_id, ta.subject_id from core.teacher_allocations ta where ta.org_id = $1 and ta.staff_id <> $2 and not exists (select 1 from core.teacher_allocations x where x.staff_id = $2 and x.section_id = ta.section_id and x.subject_id = ta.subject_id) limit 1`, [demoOrg, ids.teacher]));
    expect((await call(TEACHER, 'GET', '/planning/pacing', undefined, other)).status).toBe(403);
    const ov = await ok(COORD, 'GET', '/planning/pacing/overview');
    expect(ov.some((x: any) => x.section_id === ids.sec && x.subject_id === ids.subj)).toBe(true);
  });

  it('the nightly job refreshes forecasts and a slip alerts the teacher, the HOD and the coordinator', async () => {
    // make the class clearly behind: remove the last four weeks of logs (they come back below)
    const removed = await asOwner((c) => q<{ id: string }>(c, `update os.class_logs set deleted_at = now() where section_id = $1 and subject_id = $2 and date >= $3 and deleted_at is null returning id`, [ids.sec, ids.subj, addDays(today, -28)]));
    await asOwner((c) => c.query(`update os.pacing_guides set alerted_status = null where section_id = $1 and subject_id = $2`, [ids.sec, ids.subj]));
    const res = await asSystem(demoOrg, (c) => pacingRefreshSweep(c, ids.branch, today));
    expect(res.refreshed).toBeGreaterThan(0);
    const g = await asOwner((c) => one<{ status: string; days_behind: number; forecast: any }>(c, `select status, days_behind, forecast from os.pacing_guides where section_id = $1 and subject_id = $2`, [ids.sec, ids.subj]));
    expect(g.days_behind).toBeGreaterThan(3);
    expect(['at_risk', 'critical']).toContain(g.status);
    const owner = await asOwner((c) => one<{ email: string }>(c, `select u.email from os.pacing_guides g join core.staff s on s.id = g.staff_id join auth.users u on u.id = s.user_id where g.section_id = $1 and g.subject_id = $2`, [ids.sec, ids.subj]));
    for (const email of [owner.email, SCI_HOD, COORD]) {
      const inbox = await ok(email, 'GET', '/inbox');
      expect(inbox.some((n: any) => n.event_key === 'coverage.at_risk' && /teaching days behind/.test(n.title)), email).toBe(true);
    }
    await asOwner((c) => c.query(`update os.class_logs set deleted_at = null where id = any($1)`, [removed.map((x) => x.id)]));
  });

  it('offers a catch-up plan with options and trade-offs; the AI write-up is charged to the wallet', async () => {
    const cu = await ok(TEACHER, 'POST', '/planning/pacing/catch-up', { section_id: ids.sec, subject_id: ids.subj, deadline: 'year_end' });
    expect(cu.deadline).toBeTruthy();
    if (cu.gap > 0) {
      expect(cu.options.length).toBeGreaterThan(0);
      expect(cu.options.some((o: any) => o.closesGap)).toBe(true);
      expect(cu.recommended).toBeTruthy();
    }
    const narrated = await ok(TEACHER, 'POST', '/planning/pacing/catch-up', { section_id: ids.sec, subject_id: ids.subj, deadline: 'year_end', choose: 'compress', narrate: true });
    if (narrated.options.length) {
      expect(narrated.narrative.summary).toMatch(/Catch-up/);
      expect(narrated.credits).toBe(1);
    }
  });
});

describe('teach -> reflect -> adapt', () => {
  let planId = '';
  it('a class-level reflection logs the class, removes names and phones from the notes, and returns the signal', async () => {
    const date = addDays(today, -1);
    const r = await ok(TEACHER, 'POST', '/planning/reflections', {
      section_id: ids.sec,
      subject_id: ids.subj,
      topic_id: ids.topic,
      date,
      period_seq: 7,
      pace: 'ran_over',
      minutes_delta: 8,
      reteach: [`word equations (${ids.studentFirst} and friends), call 9876543210`],
      exit_results: [{ question: 0, pct_correct: 35 }, { question: 1, pct_correct: 90 }],
      what_worked: `Pair work with ${ids.studentName}; mail me at x@y.com`,
    });
    expect(r.signal.warmUp).toBe('reteach');
    const row = await asOwner((c) => one<{ reteach: string[]; what_worked: string }>(c, `select reteach, what_worked from os.lesson_reflections where id = $1`, [r.id]));
    expect(JSON.stringify(row)).not.toContain(ids.studentFirst);
    expect(JSON.stringify(row)).not.toContain('9876543210');
    expect(JSON.stringify(row)).not.toContain('x@y.com');
    // coverage updates automatically: a class log for the period
    const log = await asOwner((c) => maybe(c, `select 1 from os.class_logs where section_id = $1 and date = $2 and period_seq = 7`, [ids.sec, date]));
    expect(log).toBeTruthy();
    const hist = await ok(TEACHER, 'GET', '/planning/reflections', undefined, { section_id: ids.sec, subject_id: ids.subj });
    expect(hist.units.length).toBeGreaterThan(0);
    expect(hist.signal.warmUp).toBe('reteach');
  });

  it('the next plan receives the signal: it opens with a targeted reteach warm-up, uses the class profile and passes the quality checks', async () => {
    const before = seen.length;
    const gen = await ok(TEACHER, 'POST', '/planning/generate', { section_ids: [ids.sec], subject_id: ids.subj, topic_id: ids.topic2, plan_date: addDays(today, 1), period_count: 1, period_minutes: 40, teaching_model: '5E', resources: ['smart_board'], notes: `Remember ${ids.studentName} sits in front; parent 9123456780` });
    planId = gen.id;
    expect(gen.warm_up).toBe('reteach');
    const req = seen.slice(before).find((x) => x.action === 'daily_plan')!;
    expect(req.prompt).toContain('Reflection signal');
    expect(req.prompt).toContain('35% correct');
    expect(req.prompt).toContain('38 students'); // the seeded class profile, counts only
    const p = await ok(TEACHER, 'GET', `/lesson-plans/${planId}`);
    expect(p.content.flow.reduce((s: number, f: any) => s + f.minutes, 0)).toBe(40);
    expect(p.content.flow[0].phase).toBe('opening');
    expect(p.content.warm_up.kind).toBe('reteach');
    expect(p.content.differentiation.groups.map((g: any) => g.size)).toEqual([9, 21, 8]);
    expect(p.content.bilingual.language).toBe('te');
    expect(p.content.exit_ticket.every((e: any) => e.objectives.length > 0)).toBe(true);
    const genRow = await asOwner((c) => one<{ status: string; credits: number; action: string }>(c, `select status, credits, action from core.ai_generations where linked_id = $1`, [planId]));
    expect(genRow).toMatchObject({ status: 'ok', action: 'daily_plan' });
    expect(Number(genRow.credits)).toBe(1);
  });

  it('insights: automatic quality score, Bloom balance, alignment and curriculum tags', async () => {
    const ins = await ok(TEACHER, 'GET', `/lesson-plans/${planId}/insights`);
    expect(ins.alignment.plan.unassessed).toEqual([]);
    expect(ins.bloom.plan.verdict).toBe('balanced');
    expect(ins.quality.auto.total).toBeGreaterThan(60);
    expect(ins.tags.outcomes.some((o: any) => o.used)).toBe(true);
    expect(ins.warm_up.kind).toBe('reteach');
  });

  it('materials: every kind from one plan with the mock, tied to the objectives, saved and linked to the question bank', async () => {
    for (const kind of ['worksheet', 'quiz', 'exit_ticket', 'rubric', 'homework', 'vocabulary', 'board_layout', 'discussion']) {
      const m = await ok(TEACHER, 'POST', `/lesson-plans/${planId}/materials`, { kind, link_to_bank: true });
      expect(m.kind).toBe(kind);
      if (['worksheet', 'quiz', 'exit_ticket', 'homework', 'discussion'].includes(kind)) expect(m.material.items.length).toBeGreaterThan(0);
    }
    const ws = await ok(TEACHER, 'POST', `/lesson-plans/${planId}/materials`, { kind: 'worksheet', link_to_bank: false });
    expect(ws.version).toBe(2);
    expect(new Set(ws.material.items.map((i: any) => i.tier))).toEqual(new Set(['support', 'core', 'extension']));
    expect(ws.alignment.unassessed).toEqual([]);
    const list = await ok(TEACHER, 'GET', `/lesson-plans/${planId}/materials`);
    expect(list.length).toBe(8);
    const quiz = list.find((x: any) => x.kind === 'quiz');
    expect(quiz.bank_question_ids.length).toBeGreaterThan(0);
    const bank = await asOwner((c) => q<{ status: string; source: string }>(c, `select status, source from core.question_bank where id = any($1)`, [quiz.bank_question_ids]));
    expect(bank.every((b) => b.status === 'draft' && b.source === 'ai')).toBe(true);
    const gens = await asOwner((c) => one<{ n: number; credits: number }>(c, `select count(*)::int as n, sum(credits)::numeric as credits from core.ai_generations where action = 'lesson_material' and linked_id = $1 and status = 'ok'`, [planId]));
    expect(gens.n).toBe(9);
    expect(Number(gens.credits)).toBe(4.5);
  });

  it('review: inline comments per section, a reviewer quality score, then approval; bank feedback and copy-forward', async () => {
    await ok(TEACHER, 'POST', `/lesson-plans/${planId}/workflow`, { action: 'confirm' });
    await ok(TEACHER, 'POST', `/lesson-plans/${planId}/workflow`, { action: 'submit' });
    const c1 = await ok(SCI_HOD, 'POST', `/lesson-plans/${planId}/comments`, { section_key: 'flow', body: 'Shorten the teaching phase' });
    expect((await ok(TEACHER, 'GET', '/inbox')).some((n: any) => /commented on/.test(n.title))).toBe(true);
    await ok(TEACHER, 'POST', `/lesson-plans/${planId}/comments`, { section_key: 'flow', body: 'Done, moved practice earlier', parent_id: c1.id });
    await ok(SCI_HOD, 'POST', `/planning/comments/${c1.id}/resolve`);
    const comments = await ok(TEACHER, 'GET', `/lesson-plans/${planId}/comments`);
    expect(comments.length).toBe(2);
    expect(comments.find((x: any) => x.id === c1.id).resolved_at).toBeTruthy();
    const score = await ok(SCI_HOD, 'POST', `/lesson-plans/${planId}/quality`, { alignment: 4, timing: 3, differentiation: 4, assessment: 3, note: 'Good tiers' });
    expect(score.total).toBe(Math.round((4 / 4) * 30 + (3 / 4) * 20 + (4 / 4) * 25 + (3 / 4) * 25));
    // the teacher cannot comment on someone else's plan or score her own
    expect((await call(TEACHER, 'POST', `/lesson-plans/${planId}/quality`, { alignment: 4, timing: 4, differentiation: 4, assessment: 4 })).status).toBe(403);
    // review SLA: an old submission reminds the current reviewer
    await asOwner((c) => c.query(`update os.lesson_plans set submitted_at = now() - interval '30 hours' where id = $1`, [planId]));
    expect(await asSystem(demoOrg, (c) => reviewSlaSweep(c, ids.branch, today))).toBeGreaterThan(0);
    expect((await ok(SCI_HOD, 'GET', '/inbox')).some((n: any) => /waited/.test(n.title))).toBe(true);
    await ok(SCI_HOD, 'POST', `/lesson-plans/${planId}/workflow`, { action: 'approve' });
    expect((await ok(COORD, 'POST', `/lesson-plans/${planId}/workflow`, { action: 'approve' })).status).toBe('approved');
    // bank: ratings with "what worked" (one per person), sharing with the group, search and copy-forward
    await ok(SCI_HOD, 'POST', `/lesson-plans/${planId}/bank-feedback`, { rating: 4, what_worked: 'The warm-up' });
    await ok(SCI_HOD, 'POST', `/lesson-plans/${planId}/bank-feedback`, { rating: 5 });
    const plan = await asOwner((c) => one<{ rating_sum: number; rating_count: number }>(c, `select rating_sum, rating_count from os.lesson_plans where id = $1`, [planId]));
    expect(plan.rating_count).toBe(1);
    expect((await call(TEACHER, 'POST', `/lesson-plans/${planId}/bank-feedback`, { rating: 5 })).json.error).toBe('cannot_rate_own_plan');
    expect((await ok(TEACHER, 'POST', `/lesson-plans/${planId}/share`, { share: true })).share_with_group).toBe(true);
    const bank = await ok(SCI_HOD, 'GET', '/planning/bank', undefined, { q: 'acids' });
    expect(bank.some((b: any) => b.id === planId && b.materials === 8)).toBe(true);
    const cf = await ok(TEACHER, 'POST', '/planning/copy-forward', { plan_ids: [planId] });
    expect(cf.created.length).toBe(1);
    const copy = await ok(TEACHER, 'GET', `/lesson-plans/${cf.created[0].id}`);
    expect(copy.status).toBe('draft');
    expect(copy.source_plan_id).toBe(planId);
  });

  it('the coordinator dashboard shows plans, the review queue, coverage and reflection signals', async () => {
    const d = await ok(COORD, 'GET', '/planning/dashboard');
    expect(d.plans.length).toBeGreaterThan(0);
    expect(d.coverage.some((x: any) => x.section_id === ids.sec)).toBe(true);
    expect(d.signals.some((x: any) => x.section_id === ids.sec && x.avg_correct != null)).toBe(true);
    expect(d.by_subject.length).toBeGreaterThan(0);
    expect((await call(TEACHER, 'GET', '/planning/dashboard')).status).toBe(403);
  });
});

describe('substitute-ready', () => {
  const used = new Set<string>();
  /** A future working day on which the teacher has a period (from the published timetable), not used before. */
  async function teachingPeriod(): Promise<{ date: string; period: number; section: string; subject: string }> {
    let date = addDays(today, 3);
    for (let i = 0; i < 30; i++, date = addDays(date, 1)) {
      if (isoWeekday(date) === 7 || used.has(date)) continue;
      if (await asOwner((c) => maybe(c, `select 1 from os.substitutions where absent_staff_id = $1 and date = $2`, [ids.teacher, date]))) continue;
      const e = await asOwner((c) => maybe<{ period_seq: number; section_id: string; subject_id: string }>(c, `select e.period_seq, e.section_id, e.subject_id from core.timetable_entries e join core.timetable_versions v on v.id = e.version_id and v.status = 'published' where e.staff_id = $1 and e.day = $2 and e.subject_id is not null order by e.period_seq limit 1`, [ids.teacher, isoWeekday(date)]));
      const hol = await asOwner((c) => q(c, `select 1 from core.calendar_events where org_id = $1 and layer in ('holiday','exam') and $2::date between starts_on and coalesce(ends_on, starts_on)`, [demoOrg, date]));
      if (e && !hol.length) {
        used.add(date);
        return { date, period: e.period_seq, section: e.section_id, subject: e.subject_id };
      }
    }
    throw new Error('no teaching day');
  }
  async function assign(d: { date: string; period: number; section: string; subject: string }) {
    const sub = await asOwner((c) => one<{ staff_id: string; email: string }>(c, `select s.id as staff_id, u.email from core.staff s join auth.users u on u.id = s.user_id where s.org_id = $1 and s.is_teaching and s.id <> $2 and s.status = 'active' and s.branch_id = $3 order by s.full_name limit 1`, [demoOrg, ids.teacher, ids.branch]));
    const row = await asOwner((c) => one<{ id: string }>(c, `insert into os.substitutions (org_id, branch_id, date, day, period_seq, section_id, subject_id, absent_staff_id, source, status) values ($1,$2,$3,$4,$5,$6,$7,$8,'manual','suggested') returning id`, [demoOrg, ids.branch, d.date, isoWeekday(d.date), d.period, d.section, d.subject, ids.teacher]));
    await ok(COORD, 'POST', '/substitution/assign', { substitution_id: row.id, resolution: 'substitute', substitute_staff_id: sub.staff_id });
    return { subId: row.id, subEmail: sub.email };
  }

  it('without a plan: the substitute gets a generated cover lesson from the unit, marks it delivered, the teacher hears back', async () => {
    const d = await teachingPeriod();
    const { subId, subEmail } = await assign(d);
    const v = await ok(subEmail, 'GET', `/planning/cover/${subId}`);
    expect(v.plan.kind).toBe('cover_lesson');
    const lesson = v.plan.content.cover_lesson;
    expect(lesson.steps.reduce((s: number, x: any) => s + x.minutes, 0)).toBe(v.plan.minutes);
    expect(lesson.questions.length).toBe(5);
    expect(v.can_mark).toBe(true);
    const gen = await asOwner((c) => one<{ action: string; credits: number }>(c, `select g.action, g.credits from core.ai_generations g join os.lesson_plans lp on lp.ai_generation_id = g.id where lp.id = $1`, [v.plan.id]));
    expect(gen.action).toBe('cover_lesson');
    expect(Number(gen.credits)).toBe(0.5);
    // the substitute's phone list shows it as opened
    expect((await ok(subEmail, 'GET', '/planning/cover/mine')).some((x: any) => x.id === subId && x.handoff?.opened_at)).toBe(true);
    // the absent teacher cannot mark it
    expect([403, 404]).toContain((await call(TEACHER, 'POST', `/planning/cover/${subId}/delivered`, { delivered: true })).status);
    await ok(subEmail, 'POST', `/planning/cover/${subId}/delivered`, { delivered: true, note: 'Finished Q1-4', covered_until: 'Question 4' });
    const back = await ok(TEACHER, 'GET', '/inbox');
    expect(back.some((n: any) => /delivered your lesson/.test(n.title))).toBe(true);
    const log = await asOwner((c) => maybe(c, `select 1 from os.class_logs where section_id = $1 and date = $2 and period_seq = $3`, [d.section, d.date, d.period]));
    expect(log).toBeTruthy();
  });

  it("with the teacher's own plan: the substitute reads that plan and its materials (read only) through the substitution", async () => {
    // some weekdays start with a subject that has no CBSE curriculum (art, PE...): walk forward to a day that does
    let d = await teachingPeriod();
    let topic: { id: string } | null = null;
    for (let tries = 0; tries < 7 && !topic; tries++) {
      topic = await asOwner((c) =>
        maybe<{ id: string }>(
          c,
          `select t.id from os.curriculum_topics t join os.curriculum_units u on u.id = t.unit_id join os.curriculum_subjects cs on cs.id = u.subject_id join os.curriculum_boards b on b.id = cs.board_id
            join core.programmes cl on cl.level = cs.grade_level join core.sections se on se.programme_id = cl.id join core.subjects sb on sb.id = $2 and lower(sb.name) = lower(cs.name)
           where se.id = $1 and b.org_id is null and b.key = 'CBSE' and t.kind = 'topic' order by u.seq, t.seq limit 1`,
          [d.section, d.subject],
        ),
      );
      if (!topic) d = await teachingPeriod();
    }
    if (!topic) throw new Error('no CBSE topic for any of the teacher\'s subjects');
    const gen = await ok(TEACHER, 'POST', '/planning/generate', { section_ids: [d.section], subject_id: d.subject, topic_id: topic.id, plan_date: d.date, period_count: 1, period_minutes: 40, teaching_model: 'direct', resources: [] });
    await ok(TEACHER, 'POST', `/lesson-plans/${gen.id}/materials`, { kind: 'exit_ticket', link_to_bank: false });
    await asOwner((c) => c.query(`update os.lesson_plans set status = 'approved' where id = $1`, [gen.id]));
    const { subId, subEmail } = await assign(d);
    const v = await ok(subEmail, 'GET', `/planning/cover/${subId}`);
    expect(v.plan.id).toBe(gen.id);
    expect(v.plan.kind).toBe('teacher_plan');
    expect(v.materials.map((m: any) => m.kind)).toEqual(['exit_ticket']);
    const p = await ok(subEmail, 'GET', `/lesson-plans/${gen.id}`);
    expect(p.cover_substitution_id).toBe(subId);
    expect(p.can_edit).toBe(false);
    expect((await ok(subEmail, 'GET', `/lesson-plans/${gen.id}/materials`)).length).toBe(1);
  });
});

describe('planning policy through the AI designer', () => {
  it('a plain-words request becomes the os.planning_policy block; publish changes the policy, undo restores it', async () => {
    const before = await ok(CHAIRMAN, 'GET', '/planning/policy');
    const cs = await ok(CHAIRMAN, 'POST', '/designer/plan', { prompt: 'Alert the principal when a class is 5 teaching days behind, keep 3 revision days before exams, coordinators review plans within 12 hours, reflection prompts "Did the hook work?"' });
    expect(cs.plan.ops.map((o: any) => o.block)).toEqual(['os.planning_policy']);
    expect(cs.status).toBe('validated');
    await ok(CHAIRMAN, 'POST', `/designer/changesets/${cs.id}/publish`);
    const after = await ok(CHAIRMAN, 'GET', '/planning/policy');
    expect(after).toMatchObject({ at_risk_days: 5, exam_buffer_days: 3, review_sla_hours: 12, reflection_prompts: ['Did the hook work?'] });
    expect(after.alert_roles).toContain('principal');
    await ok(CHAIRMAN, 'POST', `/designer/changesets/${cs.id}/revert`);
    expect(await ok(CHAIRMAN, 'GET', '/planning/policy')).toEqual(before);
  });
});

describe('isolation and privacy', () => {
  it('another school cannot read this school\'s pacing, reflections, materials, covers or dashboard rows', async () => {
    expect([403, 404]).toContain((await call(OTHER, 'GET', '/planning/pacing', undefined, { section_id: ids.sec, subject_id: ids.subj })).status);
    const refl = await call(OTHER, 'GET', '/planning/reflections', undefined, { section_id: ids.sec, subject_id: ids.subj });
    if (refl.status === 200) expect(refl.json.reflections).toEqual([]);
    const sub = await asOwner((c) => one<{ id: string; cover_plan_id: string }>(c, `select id, cover_plan_id from os.substitutions where org_id = $1 and cover_plan_id is not null limit 1`, [demoOrg]));
    expect([403, 404]).toContain((await call(OTHER, 'GET', `/planning/cover/${sub.id}`)).status);
    expect([403, 404]).toContain((await call(OTHER, 'GET', `/lesson-plans/${sub.cover_plan_id}/materials`)).status);
    const dash = await ok(OTHER, 'GET', '/planning/dashboard');
    expect(dash.coverage.some((x: any) => x.section_id === ids.sec)).toBe(false);
    expect(dash.signals.some((x: any) => x.section_id === ids.sec)).toBe(false);
    for (const t of ['pacing_guides', 'lesson_reflections', 'plan_materials', 'plan_comments', 'plan_quality_scores', 'cover_handoffs', 'bank_feedback', 'class_profiles']) {
      const n = await asOwner((c) => one<{ n: number }>(c, `select count(*)::int as n from os.${t} where org_id = $1`, [demoOrg]));
      expect(n.n, t).toBeGreaterThan(0);
    }
  });

  it('no personal data reaches the AI provider: no student or staff names, phone numbers or e-mails in any prompt', async () => {
    const staff = await asOwner((c) => q<{ full_name: string }>(c, `select full_name from core.staff where org_id = $1`, [demoOrg]));
    const prompts = seen.filter((r) => ['daily_plan', 'lesson_material', 'cover_lesson', 'catch_up_plan'].includes(r.action)).map((r) => `${r.system}\n${r.prompt}`);
    expect(prompts.length).toBeGreaterThan(10);
    for (const text of prompts) {
      expect(text).not.toContain(ids.studentName);
      expect(text).not.toMatch(new RegExp(`\\b${ids.studentFirst}\\b`));
      expect(text).not.toMatch(/(?:\+91[\s-]?)?[6-9]\d{9}/);
      expect(text).not.toMatch(/@[a-z0-9.-]+\.[a-z]{2,}/i);
      for (const s of staff) expect(text).not.toContain(s.full_name);
    }
  });

  it('the scheduler enqueues the nightly pacing refresh and the review SLA sweep only for orgs with the OS', async () => {
    await tick(new Date());
    const jobs = await asOwner((c) => q<{ kind: string; org_id: string }>(c, `select distinct kind, org_id from private.jobs where kind in ('pacing_refresh','plan_review_sla')`));
    expect(jobs.some((j) => j.kind === 'pacing_refresh' && j.org_id === demoOrg)).toBe(true);
    const nonOs = await asOwner((c) => q<{ id: string }>(c, `select o.id from core.organizations o where not app.org_has_product(o.id, 'os')`));
    expect(jobs.filter((j) => nonOs.some((o) => o.id === j.org_id))).toEqual([]);
  });
});
