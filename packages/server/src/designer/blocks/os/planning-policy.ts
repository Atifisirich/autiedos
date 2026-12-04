/**
 * os.planning_policy -> os.planning_policies (one row per school, key 'school'): the lesson planning specialty's
 * pacing thresholds, revision buffer, review SLA, Bloom target, reflection prompts and quality weights
 * (docs/lesson-planning-specialty.md). Same table the planning policy settings screen writes.
 */
import { DEFAULT_PLANNING_POLICY, planningPolicySchema } from '@autoed/shared';
import { maybe } from '../../../db';
import { osRoleId, type ServerBlock } from '../types';

async function row(x: Parameters<ServerBlock['read']>[0]) {
  return maybe<{ id: string; settings: Record<string, unknown> }>(x.c, `select id, settings from os.planning_policies where org_id = $1 and key = 'school' and deleted_at is null`, [x.actor.orgId]);
}

export const planningPolicyServer: ServerBlock = {
  key: 'os.planning_policy',
  async read(x) {
    const r = await row(x);
    return r ? planningPolicySchema.parse({ ...DEFAULT_PLANNING_POLICY, ...r.settings, key: 'school' }) : null;
  },
  async list(x) {
    return (await row(x)) ? [{ key: 'school', name: 'Lesson planning policy' }] : [];
  },
  async write(x, _key, s) {
    const settings = planningPolicySchema.parse({ ...s, key: 'school' });
    for (const r of settings.alert_roles) await osRoleId(x, r);
    const res = await x.c.query(
      `insert into os.planning_policies (org_id, key, name, settings) values ($1, 'school', 'Lesson planning policy', $2)
       on conflict (org_id, key) do update set settings = excluded.settings, deleted_at = null`,
      [x.actor.orgId, JSON.stringify(settings)],
    );
    if (!res.rowCount) throw new Error('planning_policy_not_written');
  },
  async remove(x) {
    await x.c.query(`update os.planning_policies set deleted_at = now() where org_id = $1 and key = 'school' and deleted_at is null`, [x.actor.orgId]);
  },
};
