/**
 * Role-based homes (docs/role-homes.md) against the seeded demo school, through the same API the web calls:
 *  - each demo role gets its persona and only its cards;
 *  - every number equals the drill-down list it opens (dashboard metrics, My Day, pacing);
 *  - CRM / ERP cards follow the org's product subscription AND the person's product access;
 *  - a module switched off for the branch removes its cards; another school's data never appears.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dispatch, type ApiResponse } from '../src/api';
import { asOwner, closePool, maybe, one } from '../src/db';
import { seedDemo } from '../src/seed/demo';

const tokens: Record<string, string> = {};
async function login(email: string): Promise<string> {
  if (tokens[email]) return tokens[email]!;
  const r = await dispatch({ method: 'POST', path: '/auth/dev-login', query: {}, headers: {}, body: { email }, ip: `homes-${email}` });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  tokens[email] = (r.json as { token: string }).token;
  return tokens[email]!;
}
async function ok(email: string, path: string, query: Record<string, string> = {}): Promise<any> {
  const token = await login(email);
  const r = (await dispatch({ method: 'GET', path, query, headers: { authorization: `Bearer ${token}` }, body: {}, ip: '127.0.0.1' })) as ApiResponse & { json: any };
  expect(r.status, `GET ${path} -> ${JSON.stringify(r.json)}`).toBe(200);
  return r.json;
}

const PRINCIPAL = 'principal@demo.school';
const TEACHER = 'deepa.teacher9@demo.school';
const COORD = 'coordinator@demo.school';
const HOD = 'priya.hod6@demo.school';
const OTHER = 'principal@hillview.school';
let org = '';
let otherOrg = '';

beforeAll(async () => {
  org = (await asOwner((c) => one<{ id: string }>(c, `select id from core.organizations where slug = 'demo'`))).id;
  if (!(await asOwner((c) => maybe(c, `select 1 from core.organizations where slug = 'hillview'`)))) await seedDemo({ slug: 'hillview', name: 'Hillview School', domain: 'hillview.school', phonePrefix: '+9191200' });
  otherOrg = (await asOwner((c) => one<{ id: string }>(c, `select id from core.organizations where slug = 'hillview'`))).id;
}, 600000);

afterAll(async () => {
  await closePool();
});

/** Gives (or takes away) a product for the demo org and one person. */
async function grant(product: 'crm' | 'erp', email: string, on: boolean) {
  await asOwner(async (c) => {
    const uid = (await one<{ id: string }>(c, `select id from auth.users where email = $1`, [email])).id;
    if (on) {
      await c.query(`insert into core.subscriptions (org_id, product_key, status) select $1, $2, 'active' where not exists (select 1 from core.subscriptions where org_id = $1 and product_key = $2)`, [org, product]);
      await c.query(`update core.subscriptions set status = 'active', ends_on = null where org_id = $1 and product_key = $2`, [org, product]);
      await c.query(`insert into core.roles (org_id, product_key, key, name) values ($1, $2, 'homes_test', 'Homes test') on conflict do nothing`, [org, product]);
      await c.query(`insert into core.user_product_access (org_id, user_id, product_key, role_key) select $1, $2, $3, 'homes_test' where not exists (select 1 from core.user_product_access where user_id = $2 and product_key = $3 and revoked_at is null)`, [org, uid, product]);
    } else {
      await c.query(`update core.user_product_access set revoked_at = now() where user_id = $1 and product_key = $2 and revoked_at is null`, [uid, product]);
      // leave the demo school as it was (OS only) once nobody holds the product
      await c.query(`update core.subscriptions set status = 'cancelled' where org_id = $1 and product_key = $2 and not exists (select 1 from core.user_product_access a where a.org_id = $1 and a.product_key = $2 and a.revoked_at is null)`, [org, product]);
    }
  });
}
const subscription = (product: 'crm' | 'erp', status: 'active' | 'suspended') => asOwner((c) => c.query(`update core.subscriptions set status = $3 where org_id = $1 and product_key = $2`, [org, product, status]));

describe('principal home', () => {
  it('shows management cards whose numbers match their drill-downs', async () => {
    const h = await ok(PRINCIPAL, '/home');
    expect(h.personas).toContain('principal');
    expect(h.cards).toEqual(expect.arrayContaining(['attendance_by_branch', 'substitutions_today', 'approvals', 'plan_alerts']));
    expect(h.cards).not.toContain('fees_due'); // the demo school has only the OS
    expect(h.cards).not.toContain('admissions');
    expect(h.cards).not.toContain('my_periods');

    const br = h.data.attendance_by_branch.find((b: any) => b.branch_id === h.branch_id);
    expect(br).toBeTruthy();
    expect(br.staff_total).toBeGreaterThan(0);
    expect(br.staff_present).toBe((await ok(PRINCIPAL, '/dashboard/drill/staff_present')).rows.length);
    expect(br.students_absent).toBe((await ok(PRINCIPAL, '/dashboard/drill/students_absent')).rows.length);
    expect(br.sections_unmarked).toBe((await ok(PRINCIPAL, '/dashboard/drill/sections_unmarked')).rows.length);
    expect(h.data.substitutions_today.total).toBe((await ok(PRINCIPAL, '/dashboard/drill/substitutions_today')).rows.length);
    expect(h.data.approvals.pending_me).toBe((await ok(PRINCIPAL, '/dashboard/drill/approvals_pending_me')).rows.length);
    const pacing = (await ok(PRINCIPAL, '/planning/pacing/overview')) as { status: string }[];
    expect(h.data.plan_alerts.total).toBe(pacing.filter((r) => r.status === 'at_risk' || r.status === 'critical').length);
  });

  it('shows fees with the ERP and admissions with the CRM, only while the person has the product', async () => {
    await grant('erp', PRINCIPAL, true);
    await grant('crm', PRINCIPAL, true);
    try {
      const h = await ok(PRINCIPAL, '/home');
      expect(h.cards).toEqual(expect.arrayContaining(['fees_due', 'admissions']));
      // the OS server never reads ERP or CRM rows: those cards carry no data here
      expect(h.data.fees_due).toBeUndefined();
      expect(h.data.admissions).toBeUndefined();
      // a teacher of the same school without ERP access gets no marks card
      expect((await ok(TEACHER, '/home')).cards).not.toContain('marks_to_enter');
      // the school's ERP subscription suspended: the person's access alone does not bring the card back
      await subscription('erp', 'suspended');
      const suspended = await ok(PRINCIPAL, '/home');
      expect(suspended.cards).not.toContain('fees_due');
      expect(suspended.cards).toContain('admissions');
      await subscription('erp', 'active');
    } finally {
      await grant('erp', PRINCIPAL, false);
      await grant('crm', PRINCIPAL, false);
    }
    const after = await ok(PRINCIPAL, '/home');
    expect(after.cards).not.toContain('fees_due');
    expect(after.cards).not.toContain('admissions');
  });

  it('drops a card when its module is switched off for the branch', async () => {
    const h = await ok(PRINCIPAL, '/home');
    await asOwner((c) => c.query(`insert into os.module_flags (org_id, branch_id, module_key, enabled) values ($1, $2, 'lesson_planner', false) on conflict (branch_id, module_key) do update set enabled = false, deleted_at = null`, [org, h.branch_id]));
    try {
      const off = await ok(PRINCIPAL, '/home');
      expect(off.cards).not.toContain('plan_alerts');
      expect(off.data.plan_alerts).toBeUndefined();
    } finally {
      await asOwner((c) => c.query(`update os.module_flags set enabled = true where branch_id = $1 and module_key = 'lesson_planner'`, [h.branch_id]));
    }
  });
});

describe('teacher home', () => {
  it("shows today's periods, covers, the plan of the day and reflections", async () => {
    const h = await ok(TEACHER, '/home');
    expect(h.personas).toEqual(['teacher']);
    expect(h.cards).toEqual(['my_periods', 'my_substitutions', 'plan_of_day', 'reflections']);
    const day = await ok(TEACHER, '/my-day', { date: h.date });
    expect(h.data.my_periods.rows.length).toBe(day.items.filter((i: any) => i.kind === 'period' || i.kind === 'substitution').length);
    const r = await ok(TEACHER, '/planning/reflect/today', { date: h.date });
    expect(h.data.reflections.pending + h.data.reflections.done).toBe(r.periods.length);
    expect(h.data.plan_of_day.rows.length).toBe(r.periods.length);
    expect(h.data.attendance_by_branch).toBeUndefined();
    expect(h.data.approvals).toBeUndefined();
  });

  it('shows marks to enter only with the ERP', async () => {
    await grant('erp', TEACHER, true);
    try {
      expect((await ok(TEACHER, '/home')).cards).toContain('marks_to_enter');
    } finally {
      await grant('erp', TEACHER, false);
    }
  });
});

describe('coordinator and HOD homes', () => {
  it('coordinator: plan reviews and pacing risk by subject', async () => {
    const h = await ok(COORD, '/home');
    expect(h.personas).toContain('coordinator');
    expect(h.cards).toEqual(expect.arrayContaining(['plan_reviews', 'pacing_by_subject']));
    expect(h.cards).not.toContain('attendance_by_branch');
    expect(h.data.plan_reviews.total).toBe((await ok(COORD, '/dashboard/drill/plans_awaiting_review')).rows.length);
    const pacing = (await ok(COORD, '/planning/pacing/overview')) as { subject: string }[];
    expect(h.data.pacing_by_subject.reduce((s: number, x: any) => s + x.on_track + x.at_risk + x.critical, 0)).toBe(pacing.length);
  });

  it('HOD: reviews for the department', async () => {
    const h = await ok(HOD, '/home');
    expect(h.personas).toContain('hod');
    expect(h.cards).toContain('plan_reviews');
  });
});

describe('isolation', () => {
  it("another school's principal sees only their own branches", async () => {
    const mine = await ok(PRINCIPAL, '/home');
    const theirs = await ok(OTHER, '/home');
    const ours = new Set(mine.data.attendance_by_branch.map((b: any) => b.branch_id));
    for (const b of theirs.data.attendance_by_branch) expect(ours.has(b.branch_id)).toBe(false);
    const theirBranches = await asOwner((c) => c.query(`select id from core.branches where org_id = $1`, [otherOrg]));
    expect(theirs.data.attendance_by_branch.every((b: any) => theirBranches.rows.some((r: { id: string }) => r.id === b.branch_id))).toBe(true);
  });
});
