/**
 * Staging top-up (docs/staging.md): adds the rows of the timetable / lesson planning specialty and recent demo activity to an
 * ALREADY LOADED demo school (slug `demo`), without truncating anything. The hosted staging database is shared with another
 * demo product, so the truncate-and-reload of supabase/staging must not be used there any more.
 * Same content as seed/demo.ts, but on the classes Deepa really teaches in the seeded timetable. Fictional data only.
 *   DATABASE_URL=postgres://postgres@localhost:54322/staging SEED_TODAY=YYYY-MM-DD tsx src/seed/staging-topup.ts   (local only)
 * then `node scripts/export-staging-topup.mjs` writes the new rows as one additive SQL file.
 */
import { randomUUID } from 'node:crypto';
import { DEFAULT_PLANNING_POLICY, addDays, dailyPlanSchema, draftMaterial, isoWeekday, planQuality, toLocal } from '@autoed/shared';
import { asOwner, closePool, insert, insertMany, maybe, one, q } from '../db';
import { pacingRefreshSweep } from '../services/planning2/pacing';

const today = process.env.SEED_TODAY || toLocal(new Date()).date;
const at = (d: string, t: string) => `${d}T${t}:00+05:30`;

const planFor = (topic: string) => ({
  objectives: [{ text: `Explain the key idea of "${topic}" with an everyday example`, bloom: 'understand', outcome_codes: [] }, { text: `Apply "${topic}" to a new situation`, bloom: 'apply', outcome_codes: [] }],
  board_elements: { competencies: ['Applies scientific concepts to daily life'], nep_elements: ['Experiential learning: short demonstration'], key_vocabulary: topic.split(' ').filter((w) => w.length > 4).slice(0, 4), success_criteria: [], assessment_objectives: [] },
  prior_knowledge: ['Ideas from the previous lesson'],
  materials: ['Notebook', 'Demonstration kit', 'Chart paper'],
  flow: [
    { phase: 'opening', minutes: 5, teacher_activity: 'Quick question on the previous lesson and a short demonstration', student_activity: 'Predict what will happen and note observations' },
    { phase: 'teaching', minutes: 15, teacher_activity: `Explain ${topic} with a labelled diagram`, student_activity: 'Draw and label the diagram' },
    { phase: 'guided_practice', minutes: 10, teacher_activity: 'Pairs answer three questions', student_activity: 'Work in pairs and compare answers' },
    { phase: 'closure', minutes: 10, teacher_activity: 'Exit ticket', student_activity: 'Answer one question independently' },
  ],
  differentiation: { support: 'Sentence starters and a word bank', core: 'Answer all three questions', extension: 'Design a small investigation' },
  questions: [{ text: `Where do you see ${topic} at home?`, level: 'higher', competency: true }],
  exit_ticket: [{ question: `State one fact about ${topic}`, answer: 'Any correct fact from the lesson' }],
  homework: { description: 'Answer questions 1 to 4 in the notebook', minutes: 20 },
  links: ['Everyday example from the neighbourhood'],
  board_work: `Title, diagram and summary of ${topic}`,
  reflection: '',
});

async function main() {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '')) throw new Error('local database only');
  await asOwner(async (c) => {
    const org = (await one<{ id: string }>(c, `select id from core.organizations where slug = 'demo'`)).id;
    if ((await q(c, `select 1 from os.planning_policies where org_id = $1`, [org])).length) throw new Error('top-up already applied');
    const staff = async (email: string) => (await one<{ id: string }>(c, `select s.id from core.staff s join auth.users u on u.id = s.user_id where u.email = $1`, [`${email}@demo.school`])).id;
    const [deepa, hod, ramesh, arjun, sneha, imran] = [await staff('deepa.teacher9'), await staff('priya.hod6'), await staff('ramesh.hod8'), await staff('arjun.teacher10'), await staff('sneha.teacher11'), await staff('imran.teacher14')];
    const b1 = (await one<{ branch_id: string }>(c, `select branch_id from core.staff where id = $1`, [deepa])).branch_id;
    const b2 = (await one<{ id: string }>(c, `select id from core.branches where org_id = $1 and id <> $2`, [org, b1])).id;
    const version = (await one<{ id: string }>(c, `select id from core.timetable_versions where branch_id = $1 and status = 'published'`, [b1])).id;
    const year = (await one<{ id: string }>(c, `select id from core.academic_years where branch_id = $1 and starts_on <= $2 and ends_on >= $2`, [b1, today])).id;
    const holidays = new Set<string>();
    for (const h of await q<{ s: string; e: string }>(c, `select starts_on::text s, ends_on::text e from core.calendar_events where org_id = $1 and (title in ('Christmas') or title like '%break%')`, [org])) for (let d = h.s; d <= h.e; d = addDays(d, 1)) holidays.add(d);
    const school = (d: string) => isoWeekday(d) !== 7 && !holidays.has(d);
    const base = { org_id: org, branch_id: b1 };

    // ---- lesson planning: year plan, class logs, plans and reflections on Deepa's classes
    const cls = await q<{ section_id: string; subject_id: string; programme_id: string; name: string; grade: string }>(
      c,
      `select distinct e.section_id, e.subject_id, se.programme_id, cl.name || ' ' || se.name as name, regexp_replace(cl.name, '\\D', '', 'g') as grade from core.timetable_entries e
         join core.sections se on se.id = e.section_id join core.programmes cl on cl.id = se.programme_id where e.version_id = $1 and e.staff_id = $2 and e.deleted_at is null order by name`,
      [version, deepa],
    );
    const plansMade: { id: string; topic: string; content: ReturnType<typeof planFor> }[] = [];
    const planned = new Set<string>();
    for (const [i, k] of cls.entries()) {
      const cs = await maybe<{ id: string }>(c, `select cs.id from os.curriculum_subjects cs join os.curriculum_boards b on b.id = cs.board_id where b.org_id is null and b.key = 'CBSE' and b.is_latest and cs.grade_level = $1 and cs.name = 'Science'`, [Number(k.grade)]);
      if (!cs) continue; // no curriculum map for this grade (CBSE Class 8 Science is not loaded)
      const chapters = await q<{ id: string; name: string; est_periods: number }>(c, `select t.id, t.name, t.est_periods from os.curriculum_topics t join os.curriculum_units u on u.id = t.unit_id where u.subject_id = $1 and t.kind = 'chapter' order by u.seq, t.seq`, [cs.id]);
      if (!planned.has(k.programme_id)) {
        planned.add(k.programme_id);
        const ap = await insert<{ id: string }>(c, 'os.annual_plans', { ...base, academic_year_id: year, programme_id: k.programme_id, subject_id: k.subject_id, curriculum_subject_id: cs.id, staff_id: deepa, status: 'published' });
        const y = await one<{ s: string; e: string }>(c, `select starts_on::text s, ends_on::text e from core.academic_years where id = $1`, [year]);
        const days = Math.round((Date.parse(y.e) - Date.parse(y.s)) / 864e5) - 45;
        const total = chapters.reduce((s, x) => s + x.est_periods, 0);
        let cur = y.s;
        for (const [n, ch] of chapters.entries()) {
          const end = addDays(cur, Math.max(1, Math.round((ch.est_periods / total) * days) - 1));
          await insert(c, 'os.annual_plan_items', { ...base, annual_plan_id: ap.id, topic_id: ch.id, seq: n + 1, planned_start: cur, planned_end: end, planned_periods: ch.est_periods });
          cur = addDays(end, 1);
        }
      }
      // teaching periods of this class since June, up to yesterday
      const slots = await q<{ day: number; period_seq: number }>(c, `select day, period_seq from core.timetable_entries where version_id = $1 and staff_id = $2 and section_id = $3 and deleted_at is null order by day, period_seq`, [version, deepa, k.section_id]);
      const past: { date: string; period_seq: number }[] = [];
      // (pacing counts periods taught: the late class logged nothing before October, e.g. a vacancy)
      for (let d = `${today.slice(0, 4)}-${i % 2 ? '06-10' : '10-12'}`; d < today; d = addDays(d, 1)) if (school(d)) for (const s of slots) if (s.day === isoWeekday(d)) past.push({ date: d, period_seq: s.period_seq });
      // how much of the syllabus each class has covered (so the forecast shows an on-track and a late class)
      const upto = Math.max(1, Math.round(chapters.length * (i % 2 ? 0.75 : 0.42)));
      const logs = past.map((p, n) => ({ ...base, section_id: k.section_id, subject_id: k.subject_id, staff_id: deepa, date: p.date, period_seq: p.period_seq, topic_id: chapters[Math.min(upto - 1, Math.floor((n / past.length) * upto))]!.id, taught_as_planned: n % 6 !== 0, topic_text: chapters[Math.min(upto - 1, Math.floor((n / past.length) * upto))]!.name, classwork: 'Notebook exercise' }));
      await insertMany(c, 'os.class_logs', logs);
      await insert(c, 'os.class_profiles', { ...base, section_id: k.section_id, subject_id: k.subject_id, profile: { size: 36 + i, below: 8 + i, at: 20, above: 8, eal: 3, sen: 1 + i, medium: 'en', notes_language: 'te', resources: ['smart_board', 'lab'] } });
      for (const [n, r] of logs.slice(-4).entries())
        await insert(c, 'os.lesson_reflections', { ...base, section_id: k.section_id, subject_id: k.subject_id, staff_id: deepa, topic_id: r.topic_id, date: r.date, period_seq: r.period_seq, pace: n === 1 ? 'ran_over' : 'as_planned', minutes_delta: n === 1 ? 6 : 0, reteach: n === 1 ? [`${r.topic_text}: worked examples`] : [], exit_results: n === 1 ? [{ question: 0, pct_correct: 45 }] : [{ question: 0, pct_correct: 78 }], what_worked: n === 2 ? 'Pair discussion before the demonstration' : null });
      // daily plans for the next teaching days (approved, submitted, draft), so review and "plan of the day" have rows
      const coming: { date: string; period_seq: number }[] = [];
      for (let d = today; d <= addDays(today, 12); d = addDays(d, 1)) if (school(d)) for (const s of slots) if (s.day === isoWeekday(d) && !coming.some((x) => x.date === d)) coming.push({ date: d, period_seq: s.period_seq });
      const nowCh = chapters[Math.min(chapters.length - 1, upto)]!;
      const topics = await q<{ id: string; name: string }>(c, `select id, name from os.curriculum_topics where parent_topic_id = $1 order by seq`, [nowCh.id]);
      for (const [n, s] of coming.slice(0, 4).entries()) {
        const t = topics[n % Math.max(1, topics.length)] ?? nowCh;
        const content = planFor(t.name);
        const status = n < 2 ? 'approved' : n === 2 ? 'submitted' : 'draft';
        const lp = await insert<{ id: string }>(c, 'os.lesson_plans', { ...base, level: 'daily', staff_id: deepa, section_id: k.section_id, section_ids: [k.section_id], subject_id: k.subject_id, topic_id: t.id, plan_date: s.date, period_count: 1, period_minutes: 40, teaching_model: '5E', content, status, confirmed_by_teacher: status !== 'draft', submitted_at: status === 'draft' ? null : at(addDays(today, -1), '15:00'), approved_at: status === 'approved' ? at(addDays(today, -1), '17:00') : null, due_at: status === 'submitted' ? at(today, '16:00') : null, in_bank: n === 0, rating_sum: n === 0 ? 9 : 0, rating_count: n === 0 ? 2 : 0, usage_count: n === 0 ? 3 : 0 });
        await insert(c, 'os.lesson_plan_versions', { ...base, plan_id: lp.id, version: 1, content, note: 'Initial' });
        if (n === 0) plansMade.push({ id: lp.id, topic: t.name, content });
      }
    }
    await insert(c, 'os.planning_policies', { org_id: org, key: 'school', name: 'Planning policy', settings: DEFAULT_PLANNING_POLICY });
    for (const p of plansMade) {
      const plan = dailyPlanSchema.parse(p.content);
      await insert(c, 'os.plan_materials', { ...base, plan_id: p.id, kind: 'worksheet', content: draftMaterial('worksheet', plan, { topic: p.topic, board: 'CBSE' }) });
      const qs = planQuality(plan, { totalMinutes: 40 });
      await insert(c, 'os.plan_quality_scores', { ...base, plan_id: p.id, source: 'auto', ...qs.scores, total: qs.total, notes: qs.notes });
      await insert(c, 'os.plan_comments', { ...base, plan_id: p.id, section_key: 'materials', author_id: hod, body: 'Add a safety note for the demonstration.' });
      await insert(c, 'os.bank_feedback', { ...base, plan_id: p.id, staff_id: ramesh, rating: 5, what_worked: 'The demonstration hooked the class.' });
    }

    // ---- timetable: rules, an example block, the live timetable as a scored option, a what-if scenario
    await insert(c, 'os.timetable_settings', { org_id: org, branch_id: null, preset: 'cbse', weights: {}, rules: {}, substitution: {} });
    await insert(c, 'os.timetable_settings', { org_id: org, branch_id: b2, preset: 'cambridge', weights: {}, rules: {}, substitution: {} });
    const arj = await q<{ id: string; day: number; period_seq: number; section_id: string; subject_id: string }>(c, `select id, day, period_seq, section_id, subject_id from core.timetable_entries where version_id = $1 and staff_id = $2 and deleted_at is null order by day, period_seq`, [version, arjun]);
    const secs = [...new Set(arj.map((x) => x.section_id))].slice(0, 2);
    await insert(c, 'os.timetable_blocks', { ...base, key: 'example_sets', name: 'Maths sets (example)', kind: 'set', section_ids: secs, periods_per_week: 5, double_periods: 0, lessons: [{ subject_id: arj[0]!.subject_id, teacher: arjun }, { subject_id: arj[0]!.subject_id, teacher: imran }], active: false });
    await insert(c, 'os.timetable_options', { ...base, version_id: version, option_group: randomUUID(), profile: 'balanced', chosen: true });
    await insert(c, 'os.timetable_scenarios', { ...base, version_id: version, name: 'Example: science teacher on leave for a day', kind: 'teacher_leave', params: { staff_id: deepa, from: addDays(today, 7), to: addDays(today, 7) }, result: { scenario: 'teacher_leave', impact: { broken_count: 0 }, options: [] } });

    // ---- substitutions: Arjun on leave today (last period still open), last week's cover delivered, Sneha on leave tomorrow (nothing arranged yet)
    const lt = async (n: string) => (await one<{ id: string }>(c, `select id from core.leave_types where org_id = $1 and name ilike $2 order by created_at limit 1`, [org, n])).id;
    const [sick, casual] = [await lt('%sick%'), await lt('%casual%')];
    const leave = await insert<{ id: string }>(c, 'core.leave_requests', { ...base, staff_id: arjun, leave_type_id: sick, start_date: today, end_date: today, days: 1, reason: 'Fever', status: 'approved', decided_at: at(addDays(today, -1), '19:00') });
    await insert(c, 'core.leave_requests', { ...base, staff_id: sneha, leave_type_id: casual, start_date: addDays(today, 1), end_date: addDays(today, 1), days: 1, reason: 'Family function', handover_note: 'Worksheets are in the staff room', status: 'approved', decided_at: at(addDays(today, -1), '19:00') });
    const cover = async (date: string, e: (typeof arj)[number], open: boolean, leaveId: string | null, prefer?: string) => {
      const free = await q<{ id: string }>(c, `select s.id from core.staff s where s.branch_id = $1 and s.is_teaching and s.status = 'active' and s.id not in ($2, $3) and not exists (select 1 from core.timetable_entries x where x.version_id = $4 and x.staff_id = s.id and x.day = $5 and x.period_seq = $6 and x.deleted_at is null)
          and not exists (select 1 from os.substitutions z where z.date = $7 and z.period_seq = $6 and z.substitute_staff_id = s.id) order by s.id = $8 desc, s.full_name`, [b1, arjun, sneha, version, e.day, e.period_seq, date, prefer ?? null]);
      const sub = open ? null : (free[0]?.id ?? null);
      const row = await insert<{ id: string }>(c, 'os.substitutions', { ...base, date, day: e.day, period_seq: e.period_seq, section_id: e.section_id, subject_id: e.subject_id, absent_staff_id: arjun, substitute_staff_id: sub, status: sub ? 'assigned' : 'uncovered', resolution: sub ? 'substitute' : null, source: 'leave', leave_request_id: leaveId, timetable_entry_id: e.id });
      if (sub) await insert(c, 'os.substitution_offers', { ...base, substitution_id: row.id, staff_id: sub, rank: 1, status: 'accepted', offered_at: at(addDays(date, -1), '19:05'), responded_at: at(addDays(date, -1), '19:20') });
      return { id: row.id, sub };
    };
    const day = arj.filter((x) => x.day === isoWeekday(today));
    for (const [i, e] of day.entries()) await cover(today, e, i === day.length - 1, leave.id, deepa);
    const lastWeek = addDays(today, -7);
    const old = arj.find((x) => x.day === isoWeekday(lastWeek));
    if (old) {
      const s = await cover(lastWeek, old, false, null);
      await insert(c, 'os.cover_handoffs', { ...base, substitution_id: s.id, absent_staff_id: arjun, substitute_staff_id: s.sub, opened_at: at(lastWeek, '09:00'), delivered: true, delivered_at: at(lastWeek, '11:00'), note: 'Revision questions done.' });
    }
    console.log('classes', cls.map((x) => x.name).join(', '), '| pacing', await pacingRefreshSweep(c, b1, today));
    console.log(await q(c, `select cl.name || ' ' || se.name as class, g.status, g.days_behind from os.pacing_guides g join core.sections se on se.id = g.section_id join core.programmes cl on cl.id = se.programme_id where g.org_id = $1`, [org]));
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => closePool());
