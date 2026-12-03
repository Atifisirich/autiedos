/**
 * Designer block os.timetable_rules -> os.timetable_settings (the school-wide row, branch_id null), the same row the
 * timetable settings screen writes (docs/timetable-specialty.md). A plan names only the settings it changes ("make PE
 * never after lunch"), so write() merges into what is there; undo restores the exact row that was there before.
 */
import { maybe, type Tx } from '../../../db';
import type { ServerBlock, Settings } from '../types';

interface Row {
  preset: string;
  weights: Record<string, unknown>;
  rules: Record<string, unknown>;
  substitution: Record<string, unknown>;
}

const get = (c: Tx, orgId: string) => maybe<Row>(c, `select preset, weights, rules, substitution from os.timetable_settings where org_id = $1 and branch_id is null and deleted_at is null`, [orgId]);

async function put(c: Tx, orgId: string, s: Row) {
  const r = await c.query(
    `insert into os.timetable_settings (org_id, branch_id, preset, weights, rules, substitution) values ($1, null, $2, $3, $4, $5)
     on conflict (org_id, branch_id) do update set preset = excluded.preset, weights = excluded.weights, rules = excluded.rules, substitution = excluded.substitution, deleted_at = null`,
    [orgId, s.preset, JSON.stringify(s.weights ?? {}), JSON.stringify(s.rules ?? {}), JSON.stringify(s.substitution ?? {})],
  );
  if (!r.rowCount) throw new Error('timetable_settings_not_written');
}

export const timetableRulesServer: ServerBlock = {
  key: 'os.timetable_rules',
  async read(x) {
    const r = await get(x.c, x.actor.orgId);
    return r ? { preset: r.preset, weights: r.weights ?? {}, rules: r.rules ?? {}, substitution: r.substitution ?? {} } : null;
  },
  async list(x) {
    return (await get(x.c, x.actor.orgId)) ? [{ key: 'school', name: 'Timetable and substitution rules' }] : [];
  },
  async write(x, _key, s: Settings) {
    const cur = await get(x.c, x.actor.orgId);
    const sub = s.substitution as Record<string, unknown> | undefined;
    const curSub = cur?.substitution ?? {};
    await put(x.c, x.actor.orgId, {
      preset: String(s.preset ?? cur?.preset ?? 'cbse'),
      weights: { ...(cur?.weights ?? {}), ...((s.weights as Record<string, unknown>) ?? {}) },
      rules: { ...(cur?.rules ?? {}), ...((s.rules as Record<string, unknown>) ?? {}) },
      substitution: { ...curSub, ...(sub ?? {}), ...(sub?.weights ? { weights: { ...((curSub.weights as Record<string, unknown>) ?? {}), ...(sub.weights as Record<string, unknown>) } } : {}) },
    });
  },
  async remove(x) {
    await x.c.query(`update os.timetable_settings set deleted_at = now() where org_id = $1 and branch_id is null and deleted_at is null`, [x.actor.orgId]);
  },
  async restore(x, _key, state) {
    if (state === null) {
      await x.c.query(`delete from os.timetable_settings where org_id = $1 and branch_id is null`, [x.actor.orgId]);
      return;
    }
    await put(x.c, x.actor.orgId, state as unknown as Row);
  },
};
