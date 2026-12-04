/**
 * Role-based home (docs/role-homes.md). GET /home answers the person's personas, the cards their home shows
 * (`homeLayout` in @autoed/shared: role + product subscription + module flag + permission) and the OS data of those
 * cards. Every number is read through the same queries and permission checks as the screens it drills into
 * (dashboard metrics, pacing overview, My Day, reflections), inside the person's row-level security.
 * CRM and ERP cards are listed here but their data comes from their own servers (the OS server cannot read them).
 */
import { homeLayout, pacingBySubject, type HomeCard } from '@autoed/shared';
import { q } from '../db';
import { localToday, moduleOn, rank, run, type Ctx } from '../core';
import { metricRows } from './reports';
import { myDay } from './tasks';
import { pacingOverview } from './planning2/pacing';
import { reflectToday } from './planning2/teach';

const TOP = 6;
const count = (rows: unknown[] | null) => (rows ? rows.length : null);

export async function home(ctx: Ctx) {
  const layout = homeLayout({ rank: (m, a) => rank(ctx, m, a), isTeaching: !!ctx.staff.is_teaching, products: ctx.products, moduleOn: (m) => moduleOn(ctx, m) });
  const has = (k: HomeCard) => layout.cards.includes(k);
  const date = localToday(ctx);
  const data: Record<string, unknown> = {};

  await run(ctx, async (c) => {
    if (has('attendance_by_branch')) {
      const branches = [];
      for (const b of ctx.branchIds) {
        const [info] = await q<{ name: string; staff_total: number; students_total: number; sections_total: number }>(
          c,
          `select b.name,
             (select count(*)::int from core.staff s where s.branch_id = b.id and s.status = 'active' and s.deleted_at is null) as staff_total,
             (select count(*)::int from core.students st where st.branch_id = b.id and st.status = 'active' and st.deleted_at is null) as students_total,
             (select count(*)::int from core.sections se join core.programmes cl on cl.id = se.programme_id where cl.branch_id = b.id and se.deleted_at is null) as sections_total
           from core.branches b where b.id = $1`,
          [b],
        );
        if (!info) continue;
        const present = await metricRows(c, ctx, 'staff_present', b);
        const absent = await metricRows(c, ctx, 'staff_absent', b);
        const students = await metricRows(c, ctx, 'students_absent', b);
        const unmarked = await metricRows(c, ctx, 'sections_unmarked', b);
        branches.push({
          branch_id: b,
          branch: info.name,
          staff_total: present ? info.staff_total : null,
          staff_present: count(present),
          staff_absent: count(absent),
          students_total: students ? info.students_total : null,
          students_absent: count(students),
          sections_total: unmarked ? info.sections_total : null,
          sections_unmarked: count(unmarked),
        });
      }
      data.attendance_by_branch = branches;
    }
    if (has('substitutions_today')) {
      const all = (await metricRows(c, ctx, 'substitutions_today', ctx.branchId)) ?? [];
      data.substitutions_today = { total: all.length, uncovered: all.filter((r) => r.status === 'uncovered' || r.status === 'suggested').length, rows: all.slice(0, TOP) };
    }
    if (has('approvals')) {
      const mine = (await metricRows(c, ctx, 'approvals_pending_me', ctx.branchId)) ?? [];
      const branch = await metricRows(c, ctx, 'approvals_pending', ctx.branchId);
      data.approvals = { pending_me: mine.length, pending_branch: count(branch), rows: mine.slice(0, TOP) };
    }
    if (has('plan_reviews')) {
      const rows = (await metricRows(c, ctx, 'plans_awaiting_review', ctx.branchId)) ?? [];
      data.plan_reviews = { total: rows.length, rows: rows.slice(0, TOP) };
    }
  });

  if (has('plan_alerts') || has('pacing_by_subject')) {
    const rows = (await pacingOverview(ctx)) as { section: string; subject: string; teacher: string | null; status: string; days_behind: number | null; pct: number | null; section_id: string; subject_id: string }[];
    const risky = rows.filter((r) => r.status === 'at_risk' || r.status === 'critical');
    if (has('plan_alerts')) data.plan_alerts = { total: risky.length, critical: risky.filter((r) => r.status === 'critical').length, rows: risky.slice(0, TOP).map((r) => ({ section: r.section, subject: r.subject, teacher: r.teacher, status: r.status, days_behind: r.days_behind, pct: r.pct, section_id: r.section_id, subject_id: r.subject_id })) };
    if (has('pacing_by_subject')) data.pacing_by_subject = pacingBySubject(rows);
  }

  if (has('my_periods') || has('my_substitutions')) {
    const day = await myDay(ctx, date);
    const items = day.items.filter((i) => i.kind === 'period' || i.kind === 'substitution');
    if (has('my_periods')) data.my_periods = { holiday: day.holiday, on_leave: day.on_leave, rows: items };
    if (has('my_substitutions')) data.my_substitutions = { rows: items.filter((i) => i.kind === 'substitution') };
  }
  if (has('plan_of_day') || has('reflections')) {
    const r = await reflectToday(ctx, date);
    if (has('plan_of_day')) data.plan_of_day = { rows: r.periods.map((p) => ({ period_seq: p.period_seq, section: p.section, subject: p.subject, plan_id: p.plan_id, plan_status: p.plan_status, topic: p.topic, substitution_id: p.substitution_id })) };
    if (has('reflections')) data.reflections = { pending: r.periods.filter((p) => !p.reflected).length, done: r.periods.filter((p) => p.reflected).length };
  }

  return { date, branch_id: ctx.branchId, personas: layout.personas, cards: layout.cards, data };
}
