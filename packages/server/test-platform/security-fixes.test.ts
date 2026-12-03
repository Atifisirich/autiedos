/**
 * Regression tests for the database findings of docs/security-review.md (migration 20261129000001_platform_security_fixes.sql).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorCode, owner, ownerQuery, tx } from './helpers';
import { buildWorld, type World } from './fixture';

let w: World;
beforeAll(async () => {
  w = await buildWorld();
}, 300000);
afterAll(async () => {
  await owner.end();
});

describe('SEC-11 erp.assessment_status answers only for the caller\'s org', () => {
  it('a parent of org A gets nothing for an org B assessment, but the status of their own org\'s', async () => {
    const b = (await ownerQuery<{ id: string; status: string }>(`select id, status from erp.assessments where org_id = $1 limit 1`, [w.B.id]))[0]!;
    const a = (await ownerQuery<{ id: string; status: string }>(`select id, status from erp.assessments where org_id = $1 limit 1`, [w.A.id]))[0]!;
    expect(b && a).toBeTruthy();
    const cross = await tx('authenticated', w.u.aGuardian, async (c) => (await c.query(`select erp.assessment_status($1, $2) as s`, [w.B.id, b.id])).rows[0].s);
    expect(cross).toBeNull();
    const own = await tx('authenticated', w.u.aGuardian, async (c) => (await c.query(`select erp.assessment_status($1, $2) as s`, [w.A.id, a.id])).rows[0].s);
    expect(own).toBe(a.status);
    // no user claims (the marks guard trigger under a server role): unchanged
    const server = await tx('erp_server', null, async (c) => (await c.query(`select erp.assessment_status($1, $2) as s`, [w.B.id, b.id])).rows[0].s);
    expect(server).toBe(b.status);
  });
});

describe('SEC-12 rate limits and lockout are server-only', () => {
  it('a signed-in user cannot bump someone else\'s login counter or read their lock state', async () => {
    expect(await errorCode('authenticated', w.u.aGuardian, `select app.rate_limit_hit('login:id:admin@a.test', 0, 900)`)).toBe('42501');
    expect(await errorCode('authenticated', w.u.aGuardian, `select app.login_allowed($1)`, [w.u.aAdmin])).toBe('42501');
  });
  it('the server roles still can', async () => {
    const ok = await tx('os_server', null, async (c) => (await c.query(`select app.rate_limit_hit('sec12:probe', 5, 60) as a, app.login_allowed($1) as b`, [w.u.aAdmin])).rows[0]);
    expect(ok).toEqual({ a: true, b: true });
  });
});
