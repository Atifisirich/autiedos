/**
 * Timetable specialty against real Postgres (docs/timetable-specialty.md), through the same API the screens use:
 * rules -> three scored options (background job) -> choose -> drag preview -> publish -> quality, diff, analytics, CSV, ICS
 * -> what-if (nothing live changes) -> substitution offers (decline escalates, expiry escalates, accept assigns) -> fairness
 * ledger -> the AI designer sets "PE never after lunch" and undo restores it -> another school sees none of it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, detectClashes, isoWeekday, toLocal } from '@autoed/shared';
import { dispatch, type ApiResponse } from '../src/api';
import { asOwner, closePool, maybe, one, q } from '../src/db';
import { setAiProvider } from '../src/adapters/ai';
import { mockGenerate } from '../src/adapters/mockAi';
import { seedDemo } from '../src/seed/demo';

const tokens: Record<string, string> = {};
async function login(email: string): Promise<string> {
  if (tokens[email]) return tokens[email]!;
  const r = await dispatch({ method: 'POST', path: '/auth/dev-login', query: {}, headers: {}, body: { email }, ip: `tts-${email}` });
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

const COORD = 'coordinator@demo.school';
const PRINCIPAL = 'principal@demo.school';
const CHAIRMAN = 'chairman@demo.school';
const TEACHER = 'deepa.teacher9@demo.school';
const OTHER = 'chairman@ttother.school';
const today = toLocal(new Date()).date;

let demoOrg = '';
let chosen = '';
let group = '';
let scenarioId = '';
let firstOffer: { id: string; staff_id: string; substitution_id: string } | null = null;

const emailOf = async (staffId: string) => (await asOwner((c) => one<{ email: string }>(c, `select u.email from core.staff s join auth.users u on u.id = s.user_id where s.id = $1`, [staffId]))).email;

beforeAll(async () => {
  demoOrg = (await asOwner((c) => one<{ id: string }>(c, `select id from core.organizations where slug = 'demo'`))).id;
  if (!(await asOwner((c) => maybe(c, `select 1 from core.organizations where slug = 'ttother'`)))) await seedDemo({ slug: 'ttother', name: 'Other Timetable School', domain: 'ttother.school', phonePrefix: '+9192000' });
  setAiProvider({
    name: 'mock',
    async generate(req) {
      return { output: mockGenerate(req.action, req.mockContext ?? {}), model: 'mock', provider: 'mock', inputTokens: 10, outputTokens: 10, providerCost: 0 };
    },
  });
}, 600000);

afterAll(async () => {
  setAiProvider(null);
  await closePool();
});

describe('rules, three options, choose, preview, publish', () => {
  it('the coordinator sets the rules (PE never right after lunch); a teacher cannot', async () => {
    const s = await ok(COORD, 'GET', '/timetable/settings');
    expect(s.keys).toContain('pe_after_lunch');
    expect(s.rules.peSubjects.length).toBeGreaterThan(0);
    expect((await call(TEACHER, 'PUT', '/timetable/settings', { preset: 'cbse' })).status).toBe(403);
    await ok(COORD, 'PUT', '/timetable/settings', { scope: 'school', preset: 'cbse', weights: { pe_after_lunch: 10 }, rules: { pe_never_after_lunch: true, lunch_after: 4 }, substitution: { mode: 'offer', offer_minutes: 20, auto_escalate: true } });
    const s2 = await ok(COORD, 'GET', '/timetable/settings');
    expect(s2.rules.peNeverAfterLunch).toBe(true);
    expect(s2.weights.pe_after_lunch).toBe(10);
    expect(s2.substitution.offerMinutes).toBe(20);
  });

  it('generates three options in the background, each scored with trade-offs, all clash-free and PE never after lunch', async () => {
    const g = await ok(COORD, 'POST', '/timetable/options', { name: 'Term 3' });
    expect(g.version_ids).toHaveLength(3);
    group = g.option_group;
    const pending = await ok(COORD, 'GET', '/timetable/options');
    expect(pending.options.every((o: any) => o.status === 'generating')).toBe(true);
    const { runDueJobs } = await import('../src/jobs');
    await import('../src/scheduler');
    const ran = await runDueJobs(20);
    expect(ran.kinds.timetable_options).toBe(1);
    const res = await ok(COORD, 'GET', '/timetable/options', undefined, { group });
    expect(res.options.map((o: any) => o.profile)).toEqual(['balanced', 'teacher_friendly', 'student_friendly']);
    expect(res.recommended).toBeTruthy();
    const pe = (await asOwner((c) => q<{ id: string }>(c, `select id from core.subjects where org_id = $1 and (name ilike '%physical%' or code in ('PE','C-PE'))`, [demoOrg]))).map((x) => x.id);
    for (const o of res.options) {
      expect(o.status).toBe('generated');
      expect(o.quality.total).toBeGreaterThan(0);
      expect(o.quality.components.length).toBe(11);
      expect(o.tradeoffs).toHaveLength(2);
      const rows = await asOwner((c) => q<{ id: string; day: number; period_seq: number; section_id: string; staff_id: string | null; room_id: string | null; subject_id: string | null; group_key: string | null; combined_key: string | null }>(c, `select id, day, period_seq, section_id, staff_id, room_id, subject_id, group_key, combined_key from core.timetable_entries where version_id = $1 and fixed_label is null`, [o.version_id]));
      expect(rows.length).toBeGreaterThan(100);
      const clashes = detectClashes(rows.map((e) => ({ id: e.id, day: e.day, periodSeq: e.period_seq, sectionId: e.section_id, staffId: e.staff_id, roomId: e.room_id, subjectId: e.subject_id, groupKey: e.group_key, combinedKey: e.combined_key })));
      expect(clashes.filter((x) => ['teacher', 'section', 'room'].includes(x.type))).toEqual([]);
      expect(rows.filter((e) => e.subject_id && pe.includes(e.subject_id) && e.period_seq === 5)).toEqual([]);
    }
  });

  it('choosing one archives the other two; the drag preview shows clashes and the quality change; publishing needs the principal', async () => {
    const res = await ok(COORD, 'GET', '/timetable/options', undefined, { group });
    chosen = res.options.find((o: any) => o.profile === 'teacher_friendly').version_id;
    await ok(COORD, 'POST', `/timetable/options/${chosen}/choose`);
    const vs = await ok(COORD, 'GET', '/timetable/versions');
    const st = (id: string) => vs.find((v: any) => v.id === id).status;
    expect(st(chosen)).toBe('generated');
    for (const o of res.options) if (o.version_id !== chosen) expect(st(o.version_id)).toBe('archived');
    const e = await asOwner((c) => one<{ id: string; day: number; period_seq: number }>(c, `select id, day, period_seq from core.timetable_entries where version_id = $1 and fixed_label is null and subject_id is not null order by day, period_seq limit 1`, [chosen]));
    const pv = await ok(COORD, 'GET', `/timetable/versions/${chosen}/preview-move`, undefined, { entry_id: e.id, day: String(e.day === 1 ? 2 : 1), period_seq: String(e.period_seq) });
    expect(pv).toHaveProperty('clashes');
    expect(typeof pv.delta.total).toBe('number');
    expect(pv.before).toBeGreaterThan(0);
    // pinned cells survive a regeneration from this version
    await ok(COORD, 'POST', `/timetable/versions/${chosen}/edit`, { op: 'lock', entry_id: e.id });
    const q1 = await ok(COORD, 'GET', `/timetable/versions/${chosen}/quality`);
    expect(q1.total).toBe(res.options.find((o: any) => o.version_id === chosen).quality.total);
    expect((await call(COORD, 'POST', `/timetable/versions/${chosen}/publish`, { effective_from: today })).status).toBe(403);
    await ok(PRINCIPAL, 'POST', `/timetable/versions/${chosen}/publish`, { effective_from: today });
  });

  it('a regeneration keeps the pinned cell', async () => {
    const pinned = await asOwner((c) => one<{ day: number; period_seq: number; section_id: string; subject_id: string; staff_id: string }>(c, `select day, period_seq, section_id, subject_id, staff_id from core.timetable_entries where version_id = $1 and locked and fixed_label is null limit 1`, [chosen]));
    const g = await ok(COORD, 'POST', '/timetable/options', { name: 'Re-run', keep_locked_from_version_id: chosen });
    const { runDueJobs } = await import('../src/jobs');
    await runDueJobs(20);
    for (const vid of g.version_ids) {
      const hit = await asOwner((c) => maybe(c, `select 1 from core.timetable_entries where version_id = $1 and day = $2 and period_seq = $3 and section_id = $4 and subject_id = $5 and staff_id = $6`, [vid, pinned.day, pinned.period_seq, pinned.section_id, pinned.subject_id, pinned.staff_id]));
      expect(hit, vid).toBeTruthy();
    }
  });
});

describe('diff, analytics, exports', () => {
  it('version diff, workload heat map and fairness, CSV and ICS', async () => {
    const seedV = await asOwner((c) => one<{ id: string }>(c, `select v.id from core.timetable_versions v join core.branches b on b.id = v.branch_id where v.org_id = $1 and v.name = 'Main timetable' and b.code = (select code from core.branches where id = (select branch_id from core.timetable_versions where id = $2))`, [demoOrg, chosen]));
    const d = await ok(COORD, 'GET', '/timetable/diff', undefined, { a: seedV.id, b: chosen });
    expect(d.total).toBeGreaterThan(0);
    expect(d.unchanged + d.total).toBeGreaterThan(100);
    expect(Object.keys(d.names.sections).length).toBeGreaterThan(0);
    const w = await ok(COORD, 'GET', '/timetable/analytics');
    expect(w.version_id).toBe(chosen);
    expect(w.heat.length).toBeGreaterThan(4);
    expect(w.fairnessIndex).toBeGreaterThan(0);
    expect(w.teachers[0].name).toBeTruthy();
    const section = await asOwner((c) => one<{ section_id: string }>(c, `select section_id from core.timetable_entries where version_id = $1 limit 1`, [chosen]));
    const csv = await call(TEACHER, 'GET', '/timetable/export.csv', undefined, { by: 'section', id: section.section_id });
    expect(csv.status).toBe(200);
    expect(csv.binary?.contentType).toContain('text/csv');
    expect(csv.binary!.buffer.toString('utf8')).toContain('Period,Time,Mon');
    const link = await ok(TEACHER, 'GET', '/timetable/ics-link', undefined, { by: 'section', id: section.section_id });
    const token = link.path.split('/').pop();
    const ics = await dispatch({ method: 'GET', path: `/timetable/ics/${token}`, query: {}, headers: {}, body: {} });
    expect(ics.status).toBe(200);
    expect(ics.text?.body).toContain('BEGIN:VEVENT');
    expect(ics.text?.body).toContain('RRULE:FREQ=WEEKLY');
    const bad = await dispatch({ method: 'GET', path: `/timetable/ics/${token!.replace(/^[0-9a-f]/, (x: string) => (x === 'a' ? 'b' : 'a'))}`, query: {}, headers: {}, body: {} });
    expect(bad.status).toBe(403);
    // the staff calendar feed now carries the teacher's lessons
    const me = await ok(TEACHER, 'GET', '/me');
    const cal = await ok(TEACHER, 'GET', '/calendar-link');
    const feed = await dispatch({ method: 'GET', path: `/calendar/${cal.token}.ics`, query: {}, headers: {}, body: {} });
    expect(feed.status).toBe(200);
    const has = await asOwner((c) => maybe(c, `select 1 from core.timetable_entries where version_id = $1 and staff_id = $2`, [chosen, me.staff.id]));
    if (has) expect(feed.text?.body).toContain('CATEGORIES:timetable');
  });
});

describe('what-if (live data never changes)', () => {
  it('teacher on leave, room out of use, bell change, new section; saving and making a draft', async () => {
    const before = await asOwner((c) => one<{ n: number }>(c, `select count(*)::int as n from core.timetable_entries where version_id = $1`, [chosen]));
    const t = await asOwner((c) => one<{ staff_id: string; day: number }>(c, `select staff_id, day from core.timetable_entries where version_id = $1 and staff_id is not null group by staff_id, day order by count(*) desc limit 1`, [chosen]));
    let from = today;
    while (isoWeekday(from) !== t.day) from = addDays(from, 1);
    const r = await ok(COORD, 'POST', '/timetable/what-if', { kind: 'teacher_leave', params: { staff_id: t.staff_id, from, to: from }, save: true, name: 'Leave test' });
    expect(r.impact.broken_count).toBeGreaterThan(0);
    expect(r.impact.occurrences).toBe(1);
    expect(r.options.map((o: any) => o.key).sort()).toEqual(['drop_periods', 'reshuffle', 'substitute_cover']);
    expect(r.options[0].uncovered).toBeLessThanOrEqual(r.options[2].uncovered);
    expect(r.id).toBeTruthy();
    scenarioId = r.id;
    const room = await asOwner((c) => maybe<{ room_id: string }>(c, `select e.room_id from core.timetable_entries e join core.rooms r on r.id = e.room_id where e.version_id = $1 and r.kind <> 'classroom' limit 1`, [chosen]));
    if (room) {
      const rr = await ok(COORD, 'POST', '/timetable/what-if', { kind: 'room_unavailable', params: { room_id: room.room_id } });
      expect(rr.impact.broken_count).toBeGreaterThan(0);
      expect(rr.options.map((o: any) => o.key).sort()).toEqual(['move_lessons', 'swap_room']);
    }
    const bell = await ok(COORD, 'POST', '/timetable/what-if', { kind: 'bell_change', params: { periods_per_day: { '6': 4 } } });
    expect(bell.options.map((o: any) => o.key)).toEqual(expect.arrayContaining(['keep_and_place', 'full_regenerate']));
    const sec = await asOwner((c) => one<{ section_id: string }>(c, `select section_id from core.timetable_entries where version_id = $1 limit 1`, [chosen]));
    const add = await ok(COORD, 'POST', '/timetable/what-if', { kind: 'add_section', params: { clone_of: sec.section_id, size: 30 } });
    expect(add.options.find((o: any) => o.key === 'keep_and_place').diff.moved).toBe(0);
    const draft = await ok(COORD, 'POST', '/timetable/what-if', { kind: 'teacher_leave', params: { staff_id: t.staff_id, from, to: from }, create_draft: 'substitute_cover' });
    expect(draft.draft_version_id).toBeTruthy();
    const dv = await asOwner((c) => one<{ status: string }>(c, `select status from core.timetable_versions where id = $1`, [draft.draft_version_id]));
    expect(dv.status).toBe('draft');
    const after = await asOwner((c) => one<{ n: number }>(c, `select count(*)::int as n from core.timetable_entries where version_id = $1`, [chosen]));
    expect(after.n).toBe(before.n);
    const list = await ok(COORD, 'GET', '/timetable/scenarios');
    expect(list.some((s: any) => s.id === scenarioId)).toBe(true);
    expect((await ok(COORD, 'GET', `/timetable/scenarios/${scenarioId}`)).result.impact.broken_count).toBeGreaterThan(0);
    expect((await call(TEACHER, 'POST', '/timetable/what-if', { kind: 'bell_change', params: { periods_per_day: { '6': 4 } } })).status).toBe(403);
  });
});

describe('substitution offers: decline escalates, expiry escalates, accept assigns; the fairness ledger', () => {
  it('works end to end', async () => {
    // a teacher with several periods on a coming working day of the published timetable
    const t = await asOwner((c) => one<{ staff_id: string; day: number }>(c, `select staff_id, day from core.timetable_entries where version_id = $1 and staff_id is not null and day between 1 and 5 group by staff_id, day having count(*) >= 3 order by count(*) desc, staff_id limit 1`, [chosen]));
    let date = addDays(today, 1);
    while (isoWeekday(date) !== t.day) date = addDays(date, 1);
    await ok(COORD, 'POST', '/substitution/mark-absent', { staff_id: t.staff_id, date });
    const board = await ok(COORD, 'GET', '/substitution', undefined, { date });
    const mine = board.filter((b: any) => b.offer_status === 'offered');
    expect(mine.length).toBeGreaterThan(0);
    // weighted ranking with the reasons
    expect(mine[0].ranked[0]).toHaveProperty('factors');
    expect(mine[0].ranked[0]).toHaveProperty('score');
    const offers = await ok(COORD, 'GET', '/substitution/offers', undefined, { date });
    const o = offers.find((x: any) => x.substitution_id === mine[0].id && x.status === 'offered');
    firstOffer = { id: o.id, staff_id: o.staff_id, substitution_id: o.substitution_id };
    const firstEmail = await emailOf(o.staff_id);
    const inbox = await ok(firstEmail, 'GET', '/inbox');
    expect(inbox.some((n: any) => n.event_key === 'substitution.assigned' && JSON.stringify(n).includes(o.id))).toBe(true);
    const myOffers = await ok(firstEmail, 'GET', '/substitution/offers/mine');
    expect(myOffers.some((x: any) => x.id === o.id && x.status === 'offered')).toBe(true);
    // someone else cannot answer it
    const otherEmail = TEACHER === firstEmail ? COORD : TEACHER;
    expect((await call(otherEmail, 'POST', `/substitution/offers/${o.id}/respond`, { accept: true })).status).toBe(404);
    // decline -> the next candidate gets the offer
    const dec = await ok(firstEmail, 'POST', `/substitution/offers/${o.id}/respond`, { accept: false, reason: 'Lab duty' });
    expect(dec.status).toBe('declined');
    expect(dec.next_offer_id).toBeTruthy();
    const second = await asOwner((c) => one<{ id: string; staff_id: string; escalated: boolean }>(c, `select id, staff_id, escalated from os.substitution_offers where id = $1`, [dec.next_offer_id]));
    expect(second.staff_id).not.toBe(o.staff_id);
    expect(second.escalated).toBe(true);
    // no answer in time -> the sweep moves it on
    await asOwner((c) => c.query(`update os.substitution_offers set expires_at = now() - interval '1 minute' where id = $1`, [second.id]));
    const sw = await ok(COORD, 'POST', '/substitution/offers/sweep');
    expect(sw.expired).toBeGreaterThanOrEqual(1);
    const third = await asOwner((c) => one<{ id: string; staff_id: string }>(c, `select id, staff_id from os.substitution_offers where substitution_id = $1 and status = 'offered'`, [o.substitution_id]));
    expect([o.staff_id, second.staff_id]).not.toContain(third.staff_id);
    // accept -> assigned, with the cover task
    const thirdEmail = await emailOf(third.staff_id);
    const acc = await ok(thirdEmail, 'POST', `/substitution/offers/${third.id}/respond`, { accept: true });
    expect(acc.status).toBe('accepted');
    const sub = await asOwner((c) => one<{ status: string; substitute_staff_id: string; task_id: string | null }>(c, `select status, substitute_staff_id, task_id from os.substitutions where id = $1`, [o.substitution_id]));
    expect(sub).toMatchObject({ status: 'assigned', substitute_staff_id: third.staff_id });
    expect(sub.task_id).toBeTruthy();
    expect((await call(thirdEmail, 'POST', `/substitution/offers/${third.id}/respond`, { accept: true })).status).toBe(409);
    // the ledger counts it
    const l = await ok(COORD, 'GET', '/substitution/ledger');
    const line = l.lines.find((x: any) => x.staffId === third.staff_id);
    expect(line.taken).toBeGreaterThanOrEqual(1);
    expect(l.lines.find((x: any) => x.staffId === o.staff_id).declined).toBeGreaterThanOrEqual(1);
    expect(l.index).toBeGreaterThan(0);
    expect((await call(TEACHER, 'GET', '/substitution/ledger')).status).toBe(403);
  });
});

describe('AI designer: "make PE never after lunch"', () => {
  it('plans, publishes into os.timetable_settings and undo restores exactly', async () => {
    const before = await asOwner((c) => maybe<{ rules: any; weights: any }>(c, `select rules, weights from os.timetable_settings where org_id = $1 and branch_id is null`, [demoOrg]));
    // start from "PE allowed" so the plan changes something
    await asOwner((c) => c.query(`update os.timetable_settings set rules = rules || '{"pe_never_after_lunch": false}'::jsonb where org_id = $1 and branch_id is null`, [demoOrg]));
    const mid = await asOwner((c) => one<{ rules: any; weights: any; substitution: any }>(c, `select rules, weights, substitution from os.timetable_settings where org_id = $1 and branch_id is null`, [demoOrg]));
    const cs = await ok(CHAIRMAN, 'POST', '/designer/plan', { prompt: 'Make PE never after lunch' });
    expect(cs.plan.ops.map((o: any) => `${o.op} ${o.block}:${o.key}`)).toEqual(['update os.timetable_rules:school']);
    expect(cs.status).toBe('validated');
    await ok(CHAIRMAN, 'POST', `/designer/changesets/${cs.id}/publish`);
    const after = await asOwner((c) => one<{ rules: any; substitution: any }>(c, `select rules, substitution from os.timetable_settings where org_id = $1 and branch_id is null`, [demoOrg]));
    expect(after.rules.pe_never_after_lunch).toBe(true);
    // the other settings stayed (the plan only names what it changes)
    expect(after.rules.lunch_after).toBe(4);
    expect(after.substitution.mode).toBe('offer');
    await ok(CHAIRMAN, 'POST', `/designer/changesets/${cs.id}/revert`);
    const back = await asOwner((c) => one<{ rules: any; weights: any; substitution: any }>(c, `select rules, weights, substitution from os.timetable_settings where org_id = $1 and branch_id is null`, [demoOrg]));
    expect(back).toEqual(mid);
    void before;
  });
});

describe('another school sees none of it', () => {
  it('options, scenarios, offers and settings stay inside the organisation', async () => {
    const opt = await ok(OTHER, 'GET', '/timetable/options', undefined, { group });
    expect(opt.options).toEqual([]);
    expect((await ok(OTHER, 'GET', '/timetable/scenarios')).some((s: any) => s.id === scenarioId)).toBe(false);
    expect((await call(OTHER, 'GET', `/timetable/scenarios/${scenarioId}`)).status).toBe(404);
    expect((await call(OTHER, 'GET', `/timetable/versions/${chosen}/quality`)).status).toBe(404);
    expect((await call(OTHER, 'GET', '/timetable/diff', undefined, { a: chosen, b: chosen })).status).toBe(404);
    expect((await call(OTHER, 'POST', `/timetable/options/${chosen}/choose`)).status).toBe(404);
    const s = await ok(OTHER, 'GET', '/timetable/settings');
    expect(s.school?.substitution?.mode).toBeUndefined();
    expect(s.rules.peNeverAfterLunch).toBe(false);
    expect((await call(OTHER, 'POST', `/substitution/offers/${firstOffer!.id}/respond`, { accept: true })).status).toBe(404);
    const offers = await ok(OTHER, 'GET', '/substitution/offers', undefined, { date: today });
    expect(offers).toEqual([]);
  });
});
