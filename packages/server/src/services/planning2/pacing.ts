/**
 * Pacing engine service (lesson planning specialty): builds a pacing guide for a section-subject from the curriculum
 * map and the REAL teaching calendar (timetable periods per weekday, holidays, exam windows with a revision buffer,
 * events and short days), keeps a live coverage forecast, alerts the HOD / coordinator when a class slips, and offers
 * a one-click catch-up plan. The timetable is read through its public tables only (core.timetable_entries of the
 * current version via planning.currentVersionId).
 */
import {
  addDays,
  buildPacingGuide,
  catchUpOptions,
  forecastCoverage,
  isoWeekday,
  teachingSlots,
  type CatchUpKind,
  type PacingChapter,
  type PacingExam,
  type PlanningPolicy,
  type TeachingCalendarInput,
} from '@autoed/shared';
import { z } from 'zod';
import { ForbiddenError, NotFoundError, ValidationError, insert, maybe, one, q, update, type Tx } from '../../db';
import { localToday, need, needModule, rank, run, staffWithRole, workCalendar, type Ctx } from '../../core';
import { notify } from '../../notify';
import { generate } from '../ai';
import { currentVersionId } from '../timetable';
import { policyOf } from './context';
import { CATCHUP_JSON_SCHEMA } from './prompts';

interface SectionInfo {
  section_id: string;
  section: string;
  programme_id: string;
  level: number | null;
  branch_id: string;
  org_id: string;
  wing_board: string | null;
  subject_id: string;
  subject: string;
}

async function sectionInfo(c: Tx, sectionId: string, subjectId: string): Promise<SectionInfo> {
  const r = await maybe<SectionInfo>(
    c,
    `select se.id as section_id, cl.name || ' ' || se.name as section, cl.id as programme_id, cl.level, cl.branch_id, cl.org_id, coalesce(cl.board, w.board) as wing_board, sb.id as subject_id, sb.name as subject
       from core.sections se join core.programmes cl on cl.id = se.programme_id left join core.wings w on w.id = cl.wing_id, core.subjects sb
      where se.id = $1 and sb.id = $2`,
    [sectionId, subjectId],
  );
  if (!r) throw new NotFoundError('section');
  return r;
}

async function currentYear(c: Tx, branchId: string) {
  return maybe<{ id: string; starts_on: string; ends_on: string }>(c, `select id, starts_on::text, ends_on::text from core.academic_years where (branch_id = $1 or branch_id is null) and is_current and deleted_at is null order by branch_id nulls last limit 1`, [branchId]);
}

/** The teaching calendar of one section-subject: timetable periods per weekday and the school calendar. */
export async function sectionCalendar(c: Tx, s: SectionInfo, from: string, to: string, policy: PlanningPolicy): Promise<TeachingCalendarInput> {
  const vid = await currentVersionId(c, s.branch_id, from > localDate() ? from : localDate());
  const perDay: Record<number, number> = {};
  if (vid) {
    const rows = await q<{ day: number; n: number }>(c, `select day, count(*)::int as n from core.timetable_entries where version_id = $1 and section_id = $2 and subject_id = $3 and deleted_at is null group by day`, [vid, s.section_id, s.subject_id]);
    for (const r of rows) perDay[r.day] = r.n;
  }
  if (!Object.keys(perDay).length) {
    const ps = await maybe<{ periods_per_week: number | null }>(c, `select periods_per_week from core.programme_subjects where programme_id = $1 and subject_id = $2 and deleted_at is null`, [s.programme_id, s.subject_id]);
    const ppw = ps?.periods_per_week ?? 5;
    for (let d = 1; d <= 6; d++) perDay[d] = Math.floor(ppw / 6) + (d <= ppw % 6 ? 1 : 0);
  }
  const cal = await workCalendar(c, s.branch_id, from, to);
  const examRows = await q<{ name: string; start: string; end: string }>(
    c,
    `select title as name, starts_on::text as start, coalesce(ends_on, starts_on)::text as "end" from core.calendar_events
      where org_id = $1 and (branch_id is null or branch_id = $2) and layer = 'exam' and deleted_at is null and coalesce(ends_on, starts_on) >= $3 and starts_on <= $4
        and (cardinality(programme_ids) = 0 or $5 = any(programme_ids))
     union all
     select name, starts_on::text, coalesce(ends_on, starts_on)::text from core.exams
      where org_id = $1 and (branch_id is null or branch_id = $2) and starts_on is not null and deleted_at is null and coalesce(ends_on, starts_on) >= $3 and starts_on <= $4
        and (cardinality(programme_ids) = 0 or $5 = any(programme_ids))`,
    [s.org_id, s.branch_id, from, to, s.programme_id],
  );
  const exams: PacingExam[] = [];
  for (const e of examRows.sort((a, b) => a.start.localeCompare(b.start))) if (!exams.some((x) => x.start === e.start)) exams.push(e);
  const evRows = await q<{ title: string; description: string | null; start: string; end: string; layer: string }>(
    c,
    `select title, description, starts_on::text as start, coalesce(ends_on, starts_on)::text as "end", layer from core.calendar_events
      where org_id = $1 and (branch_id is null or branch_id = $2) and is_working_day and deleted_at is null and layer <> 'exam' and layer <> 'holiday'
        and coalesce(ends_on, starts_on) >= $3 and starts_on <= $4 and (cardinality(programme_ids) = 0 or $5 = any(programme_ids))`,
    [s.org_id, s.branch_id, from, to, s.programme_id],
  );
  const events: { date: string; periodsLost: number; name?: string }[] = [];
  const shortDays: { date: string; factor: number }[] = [];
  for (const e of evRows) {
    const isShort = /half[\s-]?day|short day/i.test(`${e.title} ${e.description ?? ''}`);
    if (!isShort && !(policy.event_layers as string[]).includes(e.layer)) continue;
    for (let d = e.start; d <= e.end; d = addDays(d, 1)) {
      if (isShort) shortDays.push({ date: d, factor: 0.5 });
      else if (policy.event_periods_lost > 0) events.push({ date: d, periodsLost: policy.event_periods_lost, name: e.title });
    }
  }
  return { from, to, workingDays: cal.workingDays, holidays: cal.holidays, exams, events, shortDays, periodsByWeekday: perDay, examBufferDays: policy.exam_buffer_days };
}

const localDate = () => new Date().toISOString().slice(0, 10);

/** Chapters to pace: the published / draft annual plan's order (if any), else the curriculum map. */
async function chaptersFor(c: Tx, s: SectionInfo, yearId: string, curriculumSubjectId: string | null, optional: Set<string>): Promise<{ chapters: PacingChapter[]; curriculumSubjectId: string | null }> {
  const ap = await maybe<{ id: string; curriculum_subject_id: string | null }>(c, `select id, curriculum_subject_id from os.annual_plans where academic_year_id = $1 and programme_id = $2 and subject_id = $3 and deleted_at is null`, [yearId, s.programme_id, s.subject_id]);
  if (ap && !curriculumSubjectId) {
    const items = await q<{ id: string; name: string; periods: number; weight: number }>(c, `select t.id, t.name, i.planned_periods as periods, t.weight from os.annual_plan_items i join os.curriculum_topics t on t.id = i.topic_id where i.annual_plan_id = $1 and i.deleted_at is null order by i.seq`, [ap.id]);
    if (items.length) return { chapters: items.map((x) => ({ id: x.id, name: x.name, periods: x.periods, weight: x.periods, optional: optional.has(x.id) })), curriculumSubjectId: ap.curriculum_subject_id };
  }
  const csId =
    curriculumSubjectId ??
    ap?.curriculum_subject_id ??
    (
      await maybe<{ id: string }>(
        c,
        `select cs.id from os.curriculum_subjects cs join os.curriculum_boards b on b.id = cs.board_id
          where (cs.org_id is null or cs.org_id = $1) and cs.deleted_at is null and b.deleted_at is null and b.is_latest and cs.grade_level = $2 and lower(cs.name) = lower($3)
            and ($4::text is null or upper(b.key) = upper($4) or upper($4) like upper(b.key) || '%')
          order by cs.org_id nulls last limit 1`,
        [s.org_id, s.level ?? 0, s.subject, s.wing_board],
      )
    )?.id ??
    null;
  if (!csId) return { chapters: [], curriculumSubjectId: null };
  const rows = await q<{ id: string; name: string; est_periods: number; weight: number }>(c, `select t.id, t.name, t.est_periods, t.weight from os.curriculum_topics t join os.curriculum_units u on u.id = t.unit_id where u.subject_id = $1 and t.kind = 'chapter' and t.deleted_at is null order by u.seq, t.seq`, [csId]);
  return { chapters: rows.map((x) => ({ id: x.id, name: x.name, periods: x.est_periods, weight: Number(x.weight) > 1 ? Number(x.weight) : x.est_periods, optional: optional.has(x.id) })), curriculumSubjectId: csId };
}

export interface GuideRow {
  id: string;
  org_id: string;
  branch_id: string;
  academic_year_id: string;
  section_id: string;
  subject_id: string;
  staff_id: string | null;
  items: (PacingChapter & { start: string | null; end: string | null; plannedPeriods: number; examBefore: string | null; examBeforeDate: string | null })[];
  calendar: Record<string, unknown>;
  forecast: ReturnType<typeof forecastCoverage> | null;
  status: string | null;
  alerted_status: string | null;
}

/** Builds (or rebuilds) the pacing guide of a section-subject for the current year. Runs as the caller (or the system actor). */
export async function buildGuide(c: Tx, sectionId: string, subjectId: string, opts: { curriculumSubjectId?: string | null; optional?: string[]; today: string }): Promise<GuideRow | null> {
  const s = await sectionInfo(c, sectionId, subjectId);
  const year = await currentYear(c, s.branch_id);
  if (!year) return null;
  const policy = await policyOf(c, s.org_id);
  const prev = await maybe<GuideRow>(c, `select * from os.pacing_guides where academic_year_id = $1 and section_id = $2 and subject_id = $3`, [year.id, sectionId, subjectId]);
  const optional = new Set(opts.optional ?? (prev?.items ?? []).filter((i) => i.optional).map((i) => i.id));
  const { chapters, curriculumSubjectId } = await chaptersFor(c, s, year.id, opts.curriculumSubjectId ?? null, optional);
  if (!chapters.length) return null;
  const calIn = await sectionCalendar(c, s, year.starts_on, year.ends_on, policy);
  const cal = teachingSlots(calIn);
  const guide = buildPacingGuide(chapters, cal.slots, calIn.exams);
  const teacher = await maybe<{ staff_id: string }>(c, `select staff_id from core.teacher_allocations where section_id = $1 and subject_id = $2 and deleted_at is null order by created_at limit 1`, [sectionId, subjectId]);
  const lostBy = (r: string) => cal.lost.filter((l) => l.reason === r).reduce((x, l) => x + l.periods, 0);
  const row = {
    org_id: s.org_id,
    branch_id: s.branch_id,
    academic_year_id: year.id,
    section_id: sectionId,
    subject_id: subjectId,
    programme_id: s.programme_id,
    curriculum_subject_id: curriculumSubjectId,
    staff_id: teacher?.staff_id ?? prev?.staff_id ?? null,
    items: guide.items.map((i) => ({ ...i, weight: chapters.find((x) => x.id === i.id)?.weight })),
    calendar: { from: year.starts_on, to: year.ends_on, periods_by_weekday: calIn.periodsByWeekday, total_periods: cal.totalPeriods, needed: guide.neededPeriods, spare: guide.spare, compressed: guide.compressed, exams: calIn.exams, lost: { holiday: lostBy('holiday'), exam: lostBy('exam'), revision: lostBy('revision'), event: lostBy('event'), short_day: lostBy('short_day') } },
  };
  const saved = prev ? await update<GuideRow>(c, 'os.pacing_guides', prev.id, { ...row, deleted_at: null }) : await insert<GuideRow>(c, 'os.pacing_guides', row);
  return refreshForecast(c, saved, opts.today, { calIn, policy });
}

/** Recomputes the forecast from the class logs (coverage updates automatically) and alerts on a slip. */
export async function refreshForecast(c: Tx, g: GuideRow, today: string, pre?: { calIn: TeachingCalendarInput; policy: PlanningPolicy }): Promise<GuideRow> {
  const policy = pre?.policy ?? (await policyOf(c, g.org_id));
  const s = await sectionInfo(c, g.section_id, g.subject_id);
  const from = String(g.calendar.from ?? today);
  const to = String(g.calendar.to ?? today);
  const calIn = pre?.calIn ?? (await sectionCalendar(c, s, from, to, policy));
  const cal = teachingSlots(calIn);
  const guide = buildPacingGuide(
    g.items.map((i) => ({ id: i.id, name: i.name, periods: i.periods, weight: i.weight, optional: i.optional })),
    cal.slots,
    calIn.exams,
  );
  const taught = (await one<{ n: number }>(c, `select count(*)::int as n from os.class_logs where section_id = $1 and subject_id = $2 and date between $3 and $4 and deleted_at is null`, [g.section_id, g.subject_id, from, today])).n;
  const windowStart = addDays(today, -28);
  const recentTaught = (await one<{ n: number }>(c, `select count(*)::int as n from os.class_logs where section_id = $1 and subject_id = $2 and date > $3 and date <= $4 and deleted_at is null`, [g.section_id, g.subject_id, windowStart, today])).n;
  const recentPlanned = cal.slots.filter((x) => x.date > windowStart && x.date <= today).reduce((n, x) => n + x.periods, 0);
  const f = forecastCoverage({ guide, slots: cal.slots, today, taughtPeriods: taught, recent: recentPlanned >= 4 ? { planned: recentPlanned, taught: recentTaught } : null, exams: calIn.exams, policy: { atRiskDays: policy.at_risk_days, criticalDays: policy.critical_days } });
  const updated = await update<GuideRow>(c, 'os.pacing_guides', g.id, { forecast: f, status: f.status, days_behind: f.teachingDaysBehind, periods_behind: f.periodsBehind, refreshed_at: new Date().toISOString(), items: guide.items.map((i) => ({ ...i, weight: g.items.find((x) => x.id === i.id)?.weight })) });
  await slipAlert(c, updated, s, f, policy, today);
  return updated;
}

const RANK = { on_track: 0, at_risk: 1, critical: 2 } as const;

/** Slip alerts to the teacher, the HOD and the policy's roles when a class moves to at risk / critical. */
async function slipAlert(c: Tx, g: GuideRow, s: SectionInfo, f: ReturnType<typeof forecastCoverage>, policy: PlanningPolicy, today: string) {
  const prev = (g.alerted_status ?? 'on_track') as keyof typeof RANK;
  if (RANK[f.status] <= RANK[prev]) {
    if (f.status !== prev && RANK[f.status] < RANK[prev]) await c.query(`update os.pacing_guides set alerted_status = $2 where id = $1`, [g.id, f.status]);
    return;
  }
  const hod = await maybe<{ head_staff_id: string | null }>(c, `select d.head_staff_id from core.subjects sb join core.departments d on d.id = sb.department_id where sb.id = $1`, [g.subject_id]);
  const roles: string[] = [];
  for (const r of policy.alert_roles) roles.push(...(await staffWithRole(c, g.org_id, r, g.branch_id)));
  const vars = { section: s.section, subject: s.subject, days: Math.max(0, f.teachingDaysBehind), chapter: f.firstSlip?.name ?? '', exam: f.firstSlip?.exam ?? '' };
  await notify(c, {
    orgId: g.org_id,
    branchId: g.branch_id,
    staffIds: [g.staff_id, hod?.head_staff_id, ...roles],
    event: 'coverage.at_risk',
    titleKey: f.firstSlip ? 'notif.lesson2.slipExam' : 'notif.lesson2.slip',
    vars,
    link: `/os/lesson-plans/pacing?section_id=${g.section_id}&subject_id=${g.subject_id}`,
    priority: f.status === 'critical' ? 'urgent' : 'normal',
    dedupeKey: `pace:${g.id}:${f.status}:${today.slice(0, 7)}`,
  });
  await c.query(`update os.pacing_guides set alerted_status = $2 where id = $1`, [g.id, f.status]);
}

/** Nightly job (orgs with the OS, lesson planner on): builds missing guides for allocations with a map, refreshes the rest. */
export async function pacingRefreshSweep(c: Tx, branchId: string, today: string): Promise<{ built: number; refreshed: number }> {
  const year = await currentYear(c, branchId);
  if (!year) return { built: 0, refreshed: 0 };
  let built = 0;
  let refreshed = 0;
  const existing = await q<GuideRow>(c, `select * from os.pacing_guides where branch_id = $1 and academic_year_id = $2 and deleted_at is null`, [branchId, year.id]);
  for (const g of existing) {
    await c.query('savepoint pace');
    try {
      await refreshForecast(c, g, today);
      await c.query('release savepoint pace');
      refreshed++;
    } catch {
      await c.query('rollback to savepoint pace');
    }
  }
  // allocations whose class has an annual plan get a guide automatically
  const todo = await q<{ section_id: string; subject_id: string }>(
    c,
    `select distinct ta.section_id, ta.subject_id from core.teacher_allocations ta join core.sections se on se.id = ta.section_id join core.programmes cl on cl.id = se.programme_id
      where cl.branch_id = $1 and ta.deleted_at is null
        and exists (select 1 from os.annual_plans ap where ap.programme_id = cl.id and ap.subject_id = ta.subject_id and ap.academic_year_id = $2 and ap.deleted_at is null)
        and not exists (select 1 from os.pacing_guides g where g.section_id = ta.section_id and g.subject_id = ta.subject_id and g.academic_year_id = $2)`,
    [branchId, year.id],
  );
  for (const t of todo) {
    await c.query('savepoint pace');
    try {
      if (await buildGuide(c, t.section_id, t.subject_id, { today })) built++;
      await c.query('release savepoint pace');
    } catch {
      await c.query('rollback to savepoint pace');
    }
  }
  return { built, refreshed };
}

// ---------------------------------------------------------------- API
async function canSeeSectionSubject(c: Tx, ctx: Ctx, sectionId: string, subjectId: string) {
  if (rank(ctx, 'lesson_planner', 'view') >= 3 || rank(ctx, 'syllabus_coverage', 'view') >= 3) return;
  const mine = await maybe(c, `select 1 from core.teacher_allocations where staff_id = $1 and section_id = $2 and subject_id = $3 and deleted_at is null`, [ctx.staffId, sectionId, subjectId]);
  if (!mine) throw new ForbiddenError('not_your_class');
}

export async function pacingGuide(ctx: Ctx, sectionId: string, subjectId: string) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    await canSeeSectionSubject(c, ctx, sectionId, subjectId);
    const today = localToday(ctx);
    const year = await currentYear(c, ctx.branchId);
    let g = year ? await sys(() => maybe<GuideRow>(c, `select * from os.pacing_guides where academic_year_id = $1 and section_id = $2 and subject_id = $3 and deleted_at is null`, [year.id, sectionId, subjectId])) : null;
    if (!g) g = await sys(() => buildGuide(c, sectionId, subjectId, { today }));
    else if (!g.forecast || String((g as unknown as { refreshed_at: string | null }).refreshed_at ?? '').slice(0, 10) !== new Date().toISOString().slice(0, 10)) g = await sys(() => refreshForecast(c, g!, today));
    if (!g) return { guide: null };
    const s = await sectionInfo(c, sectionId, subjectId);
    return { guide: g, section: s.section, subject: s.subject, today, policy: await policyOf(c, ctx.orgId) };
  });
}

export async function rebuildGuide(ctx: Ctx, input: { section_id: string; subject_id: string; curriculum_subject_id?: string; optional_chapter_ids: string[] }) {
  need(ctx, 'lesson_planner', 'create');
  return run(ctx, async (c, sys) => {
    await canSeeSectionSubject(c, ctx, input.section_id, input.subject_id);
    const g = await sys(() => buildGuide(c, input.section_id, input.subject_id, { curriculumSubjectId: input.curriculum_subject_id ?? null, optional: input.optional_chapter_ids, today: localToday(ctx) }));
    if (!g) throw new ValidationError('no_curriculum_map');
    return { guide: g };
  });
}

/** Branch overview (coordinator) or my classes (teacher): status, days behind, first slip. */
export async function pacingOverview(ctx: Ctx) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    const year = await currentYear(c, ctx.branchId);
    if (!year) return [];
    const wide = rank(ctx, 'lesson_planner', 'view') >= 3 || rank(ctx, 'syllabus_coverage', 'view') >= 3;
    let rows = await sys(() => overviewRows(c, ctx.branchId, year.id, wide ? null : ctx.staffId));
    if (!rows.length) {
      await sys(() => pacingRefreshSweep(c, ctx.branchId, localToday(ctx)));
      rows = await sys(() => overviewRows(c, ctx.branchId, year.id, wide ? null : ctx.staffId));
    }
    return rows;
  });
}

async function overviewRows(c: Tx, branchId: string, yearId: string, staffId: string | null) {
  return q<Record<string, unknown>>(
    c,
    `select g.id, g.section_id, g.subject_id, g.staff_id, g.status, g.days_behind, g.periods_behind, g.refreshed_at, cl.name || ' ' || se.name as section, sb.name as subject, s.full_name as teacher,
            (g.forecast->>'pctCovered')::numeric as pct, g.forecast->'firstSlip' as first_slip, (g.forecast->>'pace')::numeric as pace, g.forecast->>'projectedFinish' as projected_finish
       from os.pacing_guides g join core.sections se on se.id = g.section_id join core.programmes cl on cl.id = se.programme_id join core.subjects sb on sb.id = g.subject_id left join core.staff s on s.id = g.staff_id
      where g.branch_id = $1 and g.academic_year_id = $2 and g.deleted_at is null and ($3::uuid is null or g.staff_id = $3)
      order by case g.status when 'critical' then 0 when 'at_risk' then 1 else 2 end, g.days_behind desc nulls last, cl.seq, se.name`,
    [branchId, yearId, staffId],
  );
}

export async function refreshBranch(ctx: Ctx) {
  need(ctx, 'lesson_planner', 'view', 3);
  return run(ctx, async (c, sys) => sys(() => pacingRefreshSweep(c, ctx.branchId, localToday(ctx))));
}

/** One-click catch-up plan: options with trade-offs (free); with narrate=true the AI writes the teacher-facing plan. */
export async function catchUp(ctx: Ctx, input: { section_id: string; subject_id: string; deadline: 'next_exam' | 'year_end'; choose?: CatchUpKind; narrate: boolean }) {
  needModule(ctx, 'lesson_planner');
  return run(ctx, async (c, sys) => {
    await canSeeSectionSubject(c, ctx, input.section_id, input.subject_id);
    const today = localToday(ctx);
    const year = await currentYear(c, ctx.branchId);
    if (!year) throw new ValidationError('no_academic_year');
    let g = await sys(() => maybe<GuideRow>(c, `select * from os.pacing_guides where academic_year_id = $1 and section_id = $2 and subject_id = $3 and deleted_at is null`, [year.id, input.section_id, input.subject_id]));
    if (!g) g = await sys(() => buildGuide(c, input.section_id, input.subject_id, { today }));
    if (!g || !g.forecast) throw new ValidationError('no_pacing_guide');
    const f = g.forecast;
    const remaining = f.chapters.filter((x) => !x.done);
    const exam = input.deadline === 'next_exam' ? (f.firstSlip ? { start: f.firstSlip.examDate } : ((g.calendar.exams as { start: string }[]) ?? []).find((e) => e.start > today)) : null;
    const deadline = exam?.start ?? String(g.calendar.to);
    // chapters due before the deadline, and the periods left until then
    const s = await sectionInfo(c, input.section_id, input.subject_id);
    const policy = await policyOf(c, ctx.orgId);
    const cal = teachingSlots(await sectionCalendar(c, s, addDays(today, 1), addDays(deadline, -1), policy));
    // the part of the current chapter already taught does not need to be planned again
    let cum = 0;
    const due = remaining
      .filter((x) => !exam || (x.examBeforeDate && x.examBeforeDate <= deadline))
      .map((x) => {
        const it = g!.items.find((i) => i.id === x.id)!;
        return { id: x.id, name: x.name, periods: it.plannedPeriods, optional: !!it.optional, weight: it.weight };
      });
    const taughtInto = f.taught - f.chapters.filter((x) => x.done).reduce((n, x) => n + (g!.items.find((i) => i.id === x.id)?.plannedPeriods ?? 0), 0);
    if (due[0] && taughtInto > 0) due[0] = { ...due[0], periods: Math.max(1, due[0].periods - taughtInto) };
    cum = due.reduce((n, x) => n + x.periods, 0);
    const weeksLeft = Math.max(1, Math.round(((Date.parse(deadline) - Date.parse(today)) / 86400000) / 7));
    const result = catchUpOptions({ remaining: due, availablePeriods: cal.totalPeriods, weeksLeft });
    let narrative: { summary: string; steps: string[] } | null = null;
    let credits = 0;
    if (input.narrate) {
      const option = result.options.find((o) => o.kind === (input.choose ?? result.recommended)) ?? result.options[0];
      if (option) {
        const gen = await sys(() =>
          generate<{ summary: string; steps: string[] }>(c, {
            orgId: ctx.orgId,
            branchId: ctx.branchId,
            staffId: ctx.staffId,
            action: 'catch_up_plan',
            tier: 'strong',
            system: 'You help a teacher in an Indian school recover syllabus coverage. Explain the chosen catch-up option in plain words: what changes week by week, what is compressed or moved to homework, and what to tell the HOD. Never mention student names.',
            prompt: `Class: ${s.section}, subject ${s.subject}. ${Math.max(0, f.teachingDaysBehind)} teaching days behind; pace ${f.pace}. Deadline: ${deadline}. Periods available: ${cal.totalPeriods}; needed: ${cum}.\nChosen option: ${option.kind}; saves ${option.periodsSaved} periods.\nChanges:\n${option.plan.map((p) => `- ${p.name}: ${p.from} -> ${p.to} (${p.note})`).join('\n')}${option.extraPerWeek ? `\nExtra periods per week: ${option.extraPerWeek}` : ''}`,
            jsonSchema: CATCHUP_JSON_SCHEMA,
            zod: z.object({ summary: z.string(), steps: z.array(z.string()) }),
            mockContext: { option },
            logInput: { kind: option.kind, gap: result.gap, deadline },
          }),
        );
        narrative = gen.output;
        credits = gen.credits;
      }
    }
    return { ...result, deadline, deadline_kind: exam ? 'exam' : 'year_end', days_behind: f.teachingDaysBehind, narrative, credits, weekday: isoWeekday(today) };
  });
}

export type { GuideRow as PacingGuideRow };
