/**
 * Timetable specialty (docs/timetable-specialty.md): quality settings, three scored options per generation run,
 * drag preview with clash check and quality change, what-if scenarios, version diff, workload analytics, CSV / ICS
 * exports, elective blocks, and substitution offers (accept / decline / escalate) with the fairness ledger.
 * Pure engines live in @autoed/shared (timetable/*, rules/rankSubstitutes); this file loads data, checks permissions and
 * writes rows. Everything runs as the signed-in user under RLS; notification side effects go through sys().
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  PROFILES,
  QUALITY_KEYS,
  QUALITY_PRESETS,
  DEFAULT_SUB_WEIGHTS,
  addDays,
  clashesForMove,
  diffTimetables,
  fairnessLedger,
  generateOptions,
  isoWeekday,
  nextOfferCandidate,
  presetWeights,
  qualityContext,
  qualityDelta,
  scoreTimetable,
  simulateScenario,
  withRules,
  workloadAnalytics,
  type GenEntry,
  type GenInput,
  type Profile,
  type QualityRules,
  type QualityWeights,
  type Scenario,
  type SubWeights,
  type TTEntry,
  type TeacherLimits,
  type TimetableSettingsInput,
} from '@autoed/shared';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError, asSystem, insert, insertMany, maybe, one, q, type Tx } from '../db';
import { need, needModule, run, localToday, staffWithRole, type Ctx } from '../core';
import { notify } from '../notify';
import { enqueue } from '../jobs';
import { assignInternal, buildGenInput, currentVersionId } from './timetable';

// ================================================================ settings
interface RawSettings {
  preset: 'cbse' | 'cambridge' | 'custom';
  weights: Partial<QualityWeights>;
  rules: TimetableSettingsInput['rules'];
  substitution: TimetableSettingsInput['substitution'];
}

export interface ResolvedSettings {
  preset: 'cbse' | 'cambridge' | 'custom';
  weights: QualityWeights;
  rules: QualityRules;
  substitution: { mode?: 'confirm' | 'auto' | 'offer'; ranking: 'weighted' | 'priority'; weights: SubWeights; offerMinutes: number; autoEscalate: boolean };
  dayPatterns: { key: string; name: string; periods: Record<string, number> }[];
  school: RawSettings | null;
  branch: RawSettings | null;
}

const PE_RE = /(physical|^p\.?e\.?$|games|sport|yoga|activity)/i;
const HEAVY_RE = /(math|science|physics|chemistry|biology)/i;

/** School settings merged with the branch's (branch wins), subjects resolved to ids, defaults filled in. */
export async function loadSettings(c: Tx, orgId: string, branchId: string): Promise<ResolvedSettings> {
  const rows = await q<{ branch_id: string | null; preset: RawSettings['preset']; weights: RawSettings['weights']; rules: RawSettings['rules']; substitution: RawSettings['substitution'] }>(
    c,
    `select branch_id, preset, weights, rules, substitution from os.timetable_settings where org_id = $1 and (branch_id is null or branch_id = $2) and deleted_at is null order by branch_id nulls first`,
    [orgId, branchId],
  );
  const school = rows.find((r) => !r.branch_id) ?? null;
  const branch = rows.find((r) => r.branch_id) ?? null;
  const b = await maybe<{ name: string }>(c, `select name from core.branches where id = $1`, [branchId]);
  const preset = branch?.preset ?? school?.preset ?? (/(cambridge|igcse)/i.test(b?.name ?? '') ? 'cambridge' : 'cbse');
  const weights = presetWeights(preset === 'custom' ? 'cbse' : preset, { ...(school?.weights ?? {}), ...(branch?.weights ?? {}) });
  const raw = { ...(school?.rules ?? {}), ...(branch?.rules ?? {}) };
  const sub = { ...(school?.substitution ?? {}), ...(branch?.substitution ?? {}) };
  const subjects = await q<{ id: string; code: string | null; name: string }>(c, `select id, code, name from core.subjects where org_id = $1 and (branch_id is null or branch_id = $2) and deleted_at is null`, [orgId, branchId]);
  const resolve = (names: string[] | undefined, re: RegExp) =>
    names?.length
      ? subjects.filter((s) => names.some((n) => n.toLowerCase() === s.name.toLowerCase() || n.toLowerCase() === (s.code ?? '').toLowerCase() || s.name.toLowerCase().includes(n.toLowerCase()))).map((s) => s.id)
      : subjects.filter((s) => re.test(s.name) || re.test(s.code ?? '')).map((s) => s.id);
  let lunchAfter: number | null | undefined = raw.lunch_after;
  if (lunchAfter === undefined) {
    // the bell schedule's lunch break: teaching periods before it
    const p = await q<{ kind: string; label: string; teaching_index: number | null }>(
      c,
      `select p.kind, p.label, p.teaching_index from core.periods p join core.bell_schedules bs on bs.id = p.bell_schedule_id
       where bs.branch_id = $1 and bs.active and bs.deleted_at is null and p.deleted_at is null order by bs.wing_id nulls first, bs.id, p.seq`,
      [branchId],
    );
    const i = p.findIndex((x) => x.kind === 'break' && /lunch/i.test(x.label));
    lunchAfter = i > 0 ? Math.max(0, ...p.slice(0, i).map((x) => x.teaching_index ?? 0)) || 4 : 4;
  }
  const rules = withRules({
    coreBefore: raw.core_before ?? 4,
    lunchAfter,
    peSubjectIds: resolve(raw.pe_subjects, PE_RE),
    heavySubjectIds: resolve(raw.heavy_subjects, HEAVY_RE),
    peNeverAfterLunch: raw.pe_never_after_lunch ?? false,
    labRoomTypes: raw.lab_room_types ?? ['lab', 'computer_lab'],
    maxConsecutive: raw.max_consecutive ?? 4,
    travelPeriods: raw.travel_periods ?? 1,
  });
  return {
    preset,
    weights,
    rules,
    substitution: {
      mode: sub.mode,
      ranking: sub.ranking ?? 'weighted',
      weights: { ...DEFAULT_SUB_WEIGHTS, ...(sub.weights ?? {}) } as SubWeights,
      offerMinutes: sub.offer_minutes ?? 15,
      autoEscalate: sub.auto_escalate ?? true,
    },
    dayPatterns: raw.day_patterns ?? [],
    school,
    branch,
  };
}

export async function settingsView(ctx: Ctx) {
  needModule(ctx, 'timetable');
  return run(ctx, async (c) => {
    const s = await loadSettings(c, ctx.orgId, ctx.branchId);
    const subjects = await q<{ id: string; code: string | null; name: string }>(c, `select id, code, name from core.subjects where org_id = $1 and (branch_id is null or branch_id = $2) and deleted_at is null order by name`, [ctx.orgId, ctx.branchId]);
    const byId = new Map(subjects.map((x) => [x.id, x.name]));
    return {
      preset: s.preset,
      weights: s.weights,
      presets: QUALITY_PRESETS,
      keys: QUALITY_KEYS,
      rules: { ...s.rules, peSubjects: s.rules.peSubjectIds.map((i) => byId.get(i)), heavySubjects: s.rules.heavySubjectIds.map((i) => byId.get(i)) },
      substitution: s.substitution,
      day_patterns: s.dayPatterns,
      school: s.school,
      branch: s.branch,
      can_configure: ctx.perms.get('timetable.configure') !== undefined,
    };
  });
}

export async function saveSettings(ctx: Ctx, input: TimetableSettingsInput) {
  need(ctx, 'timetable', 'configure');
  return run(ctx, async (c) => {
    const branchId = input.scope === 'branch' ? ctx.branchId : null;
    await c.query(
      `insert into os.timetable_settings (org_id, branch_id, preset, weights, rules, substitution) values ($1, $2, $3, $4, $5, $6)
       on conflict (org_id, branch_id) do update set preset = excluded.preset, weights = excluded.weights, rules = excluded.rules, substitution = excluded.substitution, deleted_at = null`,
      [ctx.orgId, branchId, input.preset, JSON.stringify(input.weights ?? {}), JSON.stringify(input.rules ?? {}), JSON.stringify(input.substitution ?? {})],
    );
    return { ok: true };
  });
}

// ================================================================ helpers
async function versionRow(c: Tx, ctx: Ctx, versionId: string) {
  const v = await maybe<{ id: string; branch_id: string; status: string; name: string; effective_from: string | null }>(c, `select id, branch_id, status, name, effective_from::text from core.timetable_versions where id = $1 and deleted_at is null`, [versionId]);
  if (!v || !ctx.branchIds.includes(v.branch_id)) throw new NotFoundError('version');
  return v;
}

/** Every row of a version in the generator's shape (fixed slots included), with the row id. */
async function genEntries(c: Tx, versionId: string): Promise<(GenEntry & { id: string })[]> {
  return (
    await q<{ id: string; day: number; period_seq: number; section_id: string; subject_id: string | null; staff_id: string | null; room_id: string | null; group_key: string | null; combined_key: string | null; fixed_label: string | null; locked: boolean }>(
      c,
      `select id, day, period_seq, section_id, subject_id, staff_id, room_id, group_key, combined_key, fixed_label, locked from core.timetable_entries where version_id = $1 and deleted_at is null`,
      [versionId],
    )
  ).map((e) => ({ id: e.id, day: e.day, periodSeq: e.period_seq, sectionId: e.section_id, subjectId: e.subject_id, staffId: e.staff_id, roomId: e.room_id, groupKey: e.group_key, combinedKey: e.combined_key, fixedLabel: e.fixed_label, locked: e.locked }));
}

/** Names for ids in results (sections, subjects, staff, rooms of the branch). */
async function names(c: Tx, branchId: string) {
  const [sec, sub, st, rm] = await Promise.all([
    q<{ id: string; name: string }>(c, `select se.id, p.name || ' ' || se.name as name from core.sections se join core.programmes p on p.id = se.programme_id where p.branch_id = $1`, [branchId]),
    q<{ id: string; name: string }>(c, `select id, name from core.subjects where org_id = (select org_id from core.branches where id = $1)`, [branchId]),
    q<{ id: string; name: string }>(c, `select id, full_name as name from core.staff where org_id = (select org_id from core.branches where id = $1)`, [branchId]),
    q<{ id: string; name: string }>(c, `select id, name from core.rooms where branch_id = $1`, [branchId]),
  ]);
  const m = (rows: { id: string; name: string }[]) => Object.fromEntries(rows.map((r) => [r.id, r.name]));
  return { sections: m(sec), subjects: m(sub), staff: m(st), rooms: m(rm) };
}

async function limitsOf(c: Tx, input: GenInput): Promise<Record<string, TeacherLimits>> {
  void c;
  return Object.fromEntries(Object.entries(input.teachers).map(([k, v]) => [k, { maxPerDay: v.maxPerDay, maxPerWeek: v.maxPerWeek, unavailable: v.unavailable }]));
}

const toTT = (e: GenEntry & { id: string }): TTEntry => ({ id: e.id, day: e.day, periodSeq: e.periodSeq, sectionId: e.sectionId, staffId: e.staffId, roomId: e.roomId, subjectId: e.subjectId, groupKey: e.groupKey, combinedKey: e.combinedKey });

async function homeRooms(c: Tx, branchId: string) {
  return new Map((await q<{ id: string; room_id: string | null }>(c, `select se.id, se.room_id from core.sections se join core.programmes p on p.id = se.programme_id where p.branch_id = $1`, [branchId])).map((r) => [r.id, r.room_id]));
}

async function writeEntries(c: Tx, orgId: string, branchId: string, versionId: string, entries: GenEntry[]) {
  const home = await homeRooms(c, branchId);
  await c.query(`delete from core.timetable_entries where version_id = $1`, [versionId]);
  await insertMany(
    c,
    'core.timetable_entries',
    entries.map((e) => ({ org_id: orgId, version_id: versionId, day: e.day, period_seq: e.periodSeq, section_id: e.sectionId, subject_id: e.subjectId, staff_id: e.staffId, room_id: e.roomId ?? (e.fixedLabel ? null : home.get(e.sectionId) ?? null), group_key: e.groupKey, combined_key: e.combinedKey ?? null, fixed_label: e.fixedLabel ?? null, locked: !!e.locked })),
  );
}

// ================================================================ three options per run
export async function startOptions(ctx: Ctx, input: { name: string; keep_locked_from_version_id?: string | null }) {
  need(ctx, 'timetable', 'create');
  need(ctx, 'timetable', 'configure');
  return run(ctx, async (c, sys) => {
    const ay = await maybe<{ id: string }>(c, `select id from core.academic_years where (branch_id = $1 or branch_id is null) and is_current and deleted_at is null order by branch_id nulls last limit 1`, [ctx.branchId]);
    const group = randomUUID();
    const versionIds: string[] = [];
    for (const profile of PROFILES) {
      const v = await insert<{ id: string }>(c, 'core.timetable_versions', { org_id: ctx.orgId, branch_id: ctx.branchId, academic_year_id: ay?.id ?? null, name: `${input.name} · ${ctx.t(`tto.profile.${profile}`)}`, status: 'generating', based_on_version_id: input.keep_locked_from_version_id ?? null });
      await insert(c, 'os.timetable_options', { org_id: ctx.orgId, branch_id: ctx.branchId, version_id: v.id, option_group: group, profile });
      versionIds.push(v.id);
    }
    const jobId = await sys(() => enqueue(c, 'timetable_options', { option_group: group, branch_id: ctx.branchId }, { branchId: ctx.branchId, dedupeKey: `ttopt:${group}`, maxAttempts: 2 }));
    await sys(() => c.query(`update core.timetable_versions set job_id = $2 where id = any($1)`, [versionIds, jobId]));
    return { option_group: group, version_ids: versionIds, job_id: jobId };
  });
}

/** Background job: one generator run per profile, scored, trade-offs stored. */
export async function runOptions(orgId: string, group: string): Promise<{ options: number; ms: number }> {
  return asSystem(orgId, async (c) => {
    const t0 = Date.now();
    const rows = await q<{ version_id: string; profile: Profile; branch_id: string; based_on_version_id: string | null }>(
      c,
      `select o.version_id, o.profile, o.branch_id, v.based_on_version_id from os.timetable_options o join core.timetable_versions v on v.id = o.version_id where o.option_group = $1 and o.deleted_at is null`,
      [group],
    );
    if (!rows.length) return { options: 0, ms: 0 };
    const branchId = rows[0]!.branch_id;
    const input = await buildGenInput(c, branchId, rows[0]!.based_on_version_id);
    const s = await loadSettings(c, orgId, branchId);
    const res = generateOptions(input, { weights: s.weights, rules: s.rules, seed: 20261204, profiles: rows.map((r) => r.profile) });
    for (const r of rows) {
      const o = res.options.find((x) => x.profile === r.profile)!;
      await writeEntries(c, orgId, branchId, r.version_id, o.result.entries);
      await c.query(`update core.timetable_versions set status = 'draft', generated_at = now(), unplaced = $2, score = $3 where id = $1`, [r.version_id, JSON.stringify(o.result.unplaced), o.result.score]);
      await c.query(`update os.timetable_options set seed = $2, weights = $3, quality = $4, profile_quality = $5, tradeoffs = $6, stats = $7 where version_id = $1`, [
        r.version_id,
        o.seed,
        JSON.stringify(o.weights),
        JSON.stringify(o.quality),
        JSON.stringify(o.profileQuality),
        JSON.stringify(res.tradeoffs.filter((t) => t.profile === r.profile)),
        JSON.stringify({ ...o.result.stats, recommended: res.recommended === r.profile }),
      ]);
    }
    return { options: rows.length, ms: Date.now() - t0 };
  });
}

export async function markOptionsFailed(orgId: string, group: string) {
  await asSystem(orgId, (c) => c.query(`update core.timetable_versions set status = 'draft', generated_at = null, unplaced = '{"failed": true}'::jsonb where id in (select version_id from os.timetable_options where option_group = $1)`, [group]));
}

export async function listOptions(ctx: Ctx, group?: string) {
  needModule(ctx, 'timetable');
  return run(ctx, async (c) => {
    const g =
      group ??
      (await maybe<{ option_group: string }>(c, `select option_group from os.timetable_options where branch_id = $1 and deleted_at is null order by created_at desc limit 1`, [ctx.branchId]))?.option_group;
    if (!g) return { option_group: null, options: [], recommended: null };
    const rows = await q<{ version_id: string; profile: Profile; quality: unknown; profile_quality: unknown; tradeoffs: unknown; stats: { recommended?: boolean } | null; chosen: boolean; name: string; status: string; unplaced: unknown; generated_at: string | null; created_at: string }>(
      c,
      `select o.version_id, o.profile, o.quality, o.profile_quality, o.tradeoffs, o.stats, o.chosen, v.name, v.unplaced, v.generated_at, o.created_at,
         (case when v.status = 'draft' and v.generated_at is not null then 'generated' when v.status = 'draft' and (v.unplaced ? 'failed') then 'failed' else v.status end) as status
       from os.timetable_options o join core.timetable_versions v on v.id = o.version_id where o.option_group = $1 and o.branch_id = $2 and o.deleted_at is null
       order by array_position(array['balanced','teacher_friendly','student_friendly'], o.profile)`,
      [g, ctx.branchId],
    );
    const unplacedOf = (u: unknown) => (Array.isArray(u) ? (u as { periods: number }[]).reduce((n, x) => n + (x.periods ?? 0), 0) : 0);
    return {
      option_group: g,
      options: rows.map((r) => ({ ...r, unplaced_periods: unplacedOf(r.unplaced), recommended: !!r.stats?.recommended })),
      recommended: rows.find((r) => r.stats?.recommended)?.profile ?? null,
    };
  });
}

/** Chooses one option: it stays a draft to review / publish, the other two are archived (they can still be opened). */
export async function chooseOption(ctx: Ctx, versionId: string) {
  need(ctx, 'timetable', 'edit');
  return run(ctx, async (c) => {
    const o = await maybe<{ option_group: string; branch_id: string }>(c, `select option_group, branch_id from os.timetable_options where version_id = $1 and deleted_at is null`, [versionId]);
    if (!o || !ctx.branchIds.includes(o.branch_id)) throw new NotFoundError('option');
    const st = await one<{ status: string }>(c, `select status from core.timetable_versions where id = $1`, [versionId]);
    if (st.status === 'generating') throw new ConflictError('still_generating');
    await c.query(`update os.timetable_options set chosen = (version_id = $2) where option_group = $1`, [o.option_group, versionId]);
    await c.query(
      `update core.timetable_versions set status = case when id = $2 then 'draft' else 'archived' end
       where id in (select version_id from os.timetable_options where option_group = $1) and status in ('draft','archived')`,
      [o.option_group, versionId],
    );
    return { version_id: versionId };
  });
}

// ================================================================ quality, drag preview, diff
export async function versionQuality(ctx: Ctx, versionId: string) {
  needModule(ctx, 'timetable');
  return run(ctx, async (c) => {
    const v = await versionRow(c, ctx, versionId);
    const s = await loadSettings(c, ctx.orgId, v.branch_id);
    const input = await buildGenInput(c, v.branch_id, null);
    return scoreTimetable(input, await genEntries(c, versionId), s.weights, s.rules);
  });
}

/** Live clash check AND quality change of moving one lesson (nothing is saved). */
export async function previewMove(ctx: Ctx, versionId: string, entryId: string, day: number, periodSeq: number) {
  needModule(ctx, 'timetable');
  return run(ctx, async (c) => {
    const v = await versionRow(c, ctx, versionId);
    const all = await genEntries(c, versionId);
    const e = all.find((x) => x.id === entryId);
    if (!e) throw new NotFoundError('entry');
    const input = await buildGenInput(c, v.branch_id, null);
    const s = await loadSettings(c, ctx.orgId, v.branch_id);
    const ctxQ = qualityContext(input);
    const moved = { ...e, day, periodSeq };
    const lessons = all.filter((x) => !x.fixedLabel);
    const clashes = clashesForMove(lessons.map(toTT), toTT(moved), await limitsOf(c, input));
    const fixedHere = all.some((x) => x.fixedLabel && x.sectionId === e.sectionId && x.day === day && x.periodSeq === periodSeq);
    const before = scoreTimetable(input, all, s.weights, s.rules, ctxQ);
    const after = scoreTimetable(input, all.map((x) => (x.id === entryId ? moved : x)), s.weights, s.rules, ctxQ);
    return { clashes, fixed_slot: fixedHere, locked: !!e.locked, before: before.total, after: after.total, delta: qualityDelta(before, after) };
  });
}

export async function diffVersions(ctx: Ctx, a: string, b: string) {
  needModule(ctx, 'timetable');
  return run(ctx, async (c) => {
    const va = await versionRow(c, ctx, a);
    await versionRow(c, ctx, b);
    const d = diffTimetables(await genEntries(c, a), await genEntries(c, b));
    return { ...d, names: await names(c, va.branch_id) };
  });
}

// ================================================================ what-if
export async function whatIf(
  ctx: Ctx,
  body: { version_id?: string | null; kind: Scenario['kind']; params: Record<string, unknown>; name?: string; save: boolean; create_draft?: string },
) {
  need(ctx, 'timetable', 'edit');
  return run(ctx, async (c) => {
    const vid = body.version_id ?? (await currentVersionId(c, ctx.branchId, localToday(ctx)));
    if (!vid) throw new ValidationError('no_published_timetable');
    const v = await versionRow(c, ctx, vid);
    const input = await buildGenInput(c, v.branch_id, null);
    const s = await loadSettings(c, ctx.orgId, v.branch_id);
    const p = body.params as { staff_id?: string; from?: string; to?: string; clone_of?: string; size?: number | null; periods_per_day?: Record<string, number>; pattern_key?: string; room_id?: string; day?: number | null; period_seq?: number | null };
    let scenario: Scenario;
    if (body.kind === 'teacher_leave') {
      if (!p.staff_id || !p.from) throw new ValidationError('staff_and_dates_required');
      const to = p.to && p.to >= p.from ? p.to : p.from;
      const dates: string[] = [];
      for (let d = p.from; d <= to && dates.length < 400; d = addDays(d, 1)) if (input.days.includes(isoWeekday(d))) dates.push(d);
      scenario = { kind: 'teacher_leave', staffId: p.staff_id, days: [...new Set(dates.map(isoWeekday))], occurrences: dates.length };
    } else if (body.kind === 'add_section') {
      if (!p.clone_of) throw new ValidationError('clone_of_required');
      scenario = { kind: 'add_section', sectionId: 'new-section', cloneOf: p.clone_of, size: p.size ?? null };
    } else if (body.kind === 'bell_change') {
      const pattern = p.pattern_key ? s.dayPatterns.find((x) => x.key === p.pattern_key)?.periods : p.periods_per_day;
      if (!pattern) throw new ValidationError('pattern_required');
      scenario = { kind: 'bell_change', periodsPerDay: Object.fromEntries(Object.entries(pattern).map(([d, n]) => [Number(d), n])) };
    } else {
      if (!p.room_id) throw new ValidationError('room_required');
      scenario = { kind: 'room_unavailable', roomId: p.room_id, day: p.day ?? null, periodSeq: p.period_seq ?? null };
    }
    const current = await genEntries(c, vid);
    const res = simulateScenario(input, current, scenario, { weights: s.weights, rules: s.rules, seed: 1, iterations: 6000 });
    const nm = await names(c, v.branch_id);
    nm.sections['new-section'] = ctx.t('tto.whatif.newSection');
    const named = (e: GenEntry) => ({ day: e.day, period_seq: e.periodSeq, section: nm.sections[e.sectionId] ?? e.sectionId, subject: e.subjectId ? nm.subjects[e.subjectId] : null, teacher: e.staffId ? nm.staff[e.staffId] : null, room: e.roomId ? nm.rooms[e.roomId] : null });
    const summary = {
      scenario: body.kind,
      params: body.params,
      version_id: vid,
      base_quality: res.baseQuality.total,
      impact: {
        broken: res.impact.broken.slice(0, 200).map(named),
        broken_count: res.impact.broken.length,
        by_section: Object.entries(res.impact.brokenBySection).map(([k, n]) => ({ section: nm.sections[k] ?? k, n })),
        affected_staff: res.impact.affectedStaff.map((x) => nm.staff[x] ?? x),
        overloads: res.impact.overloads.map((o) => ({ teacher: nm.staff[o.staffId] ?? o.staffId, demand: o.demand, max: o.max })),
        overfull: res.impact.overfull.map((o) => ({ section: nm.sections[o.sectionId] ?? o.sectionId, demand: o.demand, capacity: o.capacity })),
        occurrences: res.impact.occurrences,
      },
      options: res.options.map((o) => {
        const d = diffTimetables(current, o.entries);
        return {
          key: o.key,
          uncovered: o.uncovered,
          unplaced: o.unplaced.length,
          quality: o.quality.total,
          delta: o.delta,
          changes: o.changes,
          components: qualityDelta(res.baseQuality, o.quality).components,
          diff: { moved: d.moved.length, teacher_changed: d.teacherChanged.length, room_changed: d.roomChanged.length, added: d.added.length, removed: d.removed.length },
          samples: [
            ...d.moved.slice(0, 8).map((x) => ({ kind: 'moved', from: named({ ...x.from, groupKey: null, combinedKey: null } as GenEntry), to: named({ ...x.to, groupKey: null, combinedKey: null } as GenEntry) })),
            ...d.teacherChanged.slice(0, 8).map((x) => ({ kind: 'teacher', at: named({ ...x.at, groupKey: null, combinedKey: null } as GenEntry), from: x.fromStaffId ? nm.staff[x.fromStaffId] : null, to: x.toStaffId ? nm.staff[x.toStaffId] : null })),
            ...d.roomChanged.slice(0, 8).map((x) => ({ kind: 'room', at: named({ ...x.at, groupKey: null, combinedKey: null } as GenEntry), from: x.fromRoomId ? nm.rooms[x.fromRoomId] : null, to: x.toRoomId ? nm.rooms[x.toRoomId] : null })),
          ],
        };
      }),
    };
    let id: string | null = null;
    if (body.save) {
      const row = await insert<{ id: string }>(c, 'os.timetable_scenarios', { org_id: ctx.orgId, branch_id: v.branch_id, version_id: vid, name: body.name || ctx.t(`tto.whatif.kind.${body.kind}`), kind: body.kind, params: body.params, result: summary });
      id = row.id;
    }
    let draftId: string | null = null;
    if (body.create_draft) {
      need(ctx, 'timetable', 'create');
      const o = res.options.find((x) => x.key === body.create_draft);
      if (!o) throw new ValidationError('option_not_available');
      if (body.kind === 'add_section') throw new ValidationError('add_the_section_first');
      const d = await insert<{ id: string }>(c, 'core.timetable_versions', { org_id: ctx.orgId, branch_id: v.branch_id, academic_year_id: null, name: `${v.name} · ${ctx.t(`tto.whatif.kind.${body.kind}`)}`, status: 'draft', based_on_version_id: vid, generated_at: new Date().toISOString(), unplaced: JSON.stringify(o.unplaced) });
      await writeEntries(c, ctx.orgId, v.branch_id, d.id, o.entries);
      draftId = d.id;
    }
    return { id, draft_version_id: draftId, ...summary };
  });
}

export async function listScenarios(ctx: Ctx) {
  needModule(ctx, 'timetable');
  return run(ctx, (c) => q(c, `select id, name, kind, params, version_id, created_at, (result->>'base_quality')::numeric as base_quality, (result->'impact'->>'broken_count')::int as broken_count from os.timetable_scenarios where branch_id = $1 and deleted_at is null order by created_at desc limit 100`, [ctx.branchId]));
}

export async function getScenario(ctx: Ctx, id: string) {
  needModule(ctx, 'timetable');
  return run(ctx, async (c) => {
    const r = await maybe<{ id: string; branch_id: string; name: string; result: Record<string, unknown> }>(c, `select id, branch_id, name, kind, params, result, created_at from os.timetable_scenarios where id = $1 and deleted_at is null`, [id]);
    if (!r || !ctx.branchIds.includes(r.branch_id)) throw new NotFoundError();
    return r;
  });
}

export async function deleteScenario(ctx: Ctx, id: string) {
  need(ctx, 'timetable', 'edit');
  return run(ctx, async (c) => {
    const r = await c.query(`update os.timetable_scenarios set deleted_at = now() where id = $1 and branch_id = any($2) and deleted_at is null`, [id, ctx.branchIds]);
    if (!r.rowCount) throw new NotFoundError();
    return { ok: true };
  });
}

// ================================================================ blocks
export async function listBlocks(ctx: Ctx) {
  needModule(ctx, 'timetable');
  return run(ctx, (c) => q(c, `select id, key, name, kind, section_ids, periods_per_week, double_periods, lessons, active from os.timetable_blocks where branch_id = $1 and deleted_at is null order by name`, [ctx.branchId]));
}

export async function saveBlock(ctx: Ctx, b: { id?: string; key: string; name: string; kind: string; section_ids: string[]; periods_per_week: number; double_periods: number; lessons: unknown[]; active: boolean }) {
  need(ctx, 'timetable', 'configure');
  return run(ctx, async (c) => {
    const row = await one<{ id: string }>(
      c,
      `insert into os.timetable_blocks (org_id, branch_id, key, name, kind, section_ids, periods_per_week, double_periods, lessons, active) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (org_id, branch_id, key) do update set name = excluded.name, kind = excluded.kind, section_ids = excluded.section_ids, periods_per_week = excluded.periods_per_week,
         double_periods = excluded.double_periods, lessons = excluded.lessons, active = excluded.active, deleted_at = null returning id`,
      [ctx.orgId, ctx.branchId, b.key, b.name, b.kind, b.section_ids, b.periods_per_week, b.double_periods, JSON.stringify(b.lessons), b.active],
    );
    return row;
  });
}

export async function deleteBlock(ctx: Ctx, id: string) {
  need(ctx, 'timetable', 'configure');
  return run(ctx, async (c) => {
    await c.query(`update os.timetable_blocks set deleted_at = now() where id = $1 and branch_id = $2`, [id, ctx.branchId]);
    return { ok: true };
  });
}

// ================================================================ workload analytics
export async function analytics(ctx: Ctx, versionId?: string) {
  needModule(ctx, 'timetable');
  return run(ctx, async (c) => {
    const vid = versionId ?? (await currentVersionId(c, ctx.branchId, localToday(ctx)));
    if (!vid) return null;
    const v = await versionRow(c, ctx, vid);
    const input = await buildGenInput(c, v.branch_id, null);
    const periods = Math.max(1, ...input.sections.flatMap((s) => input.days.map((d) => (typeof s.periodsPerDay === 'number' ? s.periodsPerDay : s.periodsPerDay[d] ?? 0))));
    const rooms = await q<{ id: string }>(c, `select id from core.rooms where branch_id = $1 and deleted_at is null and kind <> 'classroom'`, [v.branch_id]);
    const entries = await genEntries(c, vid);
    const w = workloadAnalytics(entries, { days: input.days, periods, teachers: Object.fromEntries(Object.entries(input.teachers).map(([k, t]) => [k, { maxPerWeek: t.maxPerWeek }])), rooms });
    const nm = await names(c, v.branch_id);
    return {
      version_id: vid,
      ...w,
      teachers: w.teachers.map((t) => ({ ...t, name: nm.staff[t.staffId] ?? t.staffId })).sort((a, b) => b.week - a.week || a.name.localeCompare(b.name)),
      rooms: w.rooms.map((r) => ({ ...r, name: nm.rooms[r.roomId] ?? r.roomId })).sort((a, b) => b.utilisation - a.utilisation),
    };
  });
}

// ================================================================ CSV and ICS
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function gridCsv(g: { entries: { day: number; period_seq: number; subject_name?: string | null; fixed_label?: string | null; staff_name?: string | null; section_name?: string | null; room_name?: string | null }[]; periods: { teaching_index: number; label: string; starts_at?: string; ends_at?: string }[] }, by: string, dayNames: string[], days: number[], parent = false): string {
  const lines = [[csvCell('Period'), csvCell('Time'), ...days.map((d) => csvCell(dayNames[d] ?? d))].join(',')];
  for (const p of g.periods) {
    const row = [csvCell(p.label), csvCell(`${p.starts_at?.slice(0, 5) ?? ''}-${p.ends_at?.slice(0, 5) ?? ''}`)];
    for (const d of days) {
      const cell = g.entries
        .filter((e) => e.day === d && e.period_seq === p.teaching_index)
        .map((e) => [e.fixed_label ?? e.subject_name, parent ? null : by === 'section' ? e.staff_name : e.section_name, parent ? null : e.room_name].filter(Boolean).join(' / '))
        .join(' + ');
      row.push(csvCell(cell));
    }
    lines.push(row.join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function icsSig(payload: string): string {
  return createHmac('sha256', process.env.AUTH_JWT_SECRET ?? 'dev-secret').update(`ttics:${payload}`).digest('hex').slice(0, 32);
}

/** Signed, revocable-by-secret link to a class or teacher timetable as an ICS calendar (kind: teacher | section | parent). */
export function icsToken(orgId: string, kind: 'teacher' | 'section' | 'parent', id: string): string {
  const payload = `${orgId}.${kind}.${id}`;
  return `${payload}.${icsSig(payload)}`;
}

export async function icsLink(ctx: Ctx, by: string, id: string) {
  needModule(ctx, 'timetable');
  const kind = by === 'teacher' ? 'teacher' : by === 'parent' ? 'parent' : 'section';
  if (kind === 'teacher' && id !== ctx.staffId) need(ctx, 'timetable', 'view', 3);
  return run(ctx, async (c) => {
    const ok = kind === 'teacher' ? await maybe(c, `select 1 from core.staff where id = $1`, [id]) : await maybe(c, `select 1 from core.sections where id = $1`, [id]);
    if (!ok) throw new NotFoundError();
    return { path: `/api/os/timetable/ics/${icsToken(ctx.orgId, kind, id)}.ics` };
  });
}

const icsDate = (d: string, hhmm: string) => `${d.replace(/-/g, '')}T${hhmm.replace(':', '').slice(0, 4)}00`;
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/[,;]/g, ' ').replace(/\n/g, ' ');

/** Weekly recurring VEVENTs for a teacher's or a class's lessons in the published timetable (shared with the staff calendar feed). */
export async function lessonEvents(c: Tx, kind: 'teacher' | 'section' | 'parent', id: string, branchId: string): Promise<string[]> {
  const today = new Date().toISOString().slice(0, 10);
  const vid = await currentVersionId(c, branchId, today);
  if (!vid) return [];
  const v = await one<{ effective_from: string | null }>(c, `select effective_from::text from core.timetable_versions where id = $1`, [vid]);
  const ay = await maybe<{ ends_on: string }>(c, `select ends_on::text from core.academic_years where (branch_id = $1 or branch_id is null) and is_current and deleted_at is null order by branch_id nulls last limit 1`, [branchId]);
  const rows = await q<{ day: number; period_seq: number; subject: string | null; fixed_label: string | null; teacher: string | null; section: string; room: string | null; starts_at: string | null; ends_at: string | null; tz: string }>(
    c,
    `select e.day, e.period_seq, sb.name as subject, e.fixed_label, s.full_name as teacher, cl.name || ' ' || se.name as section, r.name as room,
       (select p.starts_at::text from core.periods p join core.bell_schedules bs on bs.id = p.bell_schedule_id where bs.branch_id = $3 and bs.active and p.kind = 'period' and p.teaching_index = e.period_seq and p.deleted_at is null and (bs.wing_id is null or bs.wing_id = cl.wing_id) order by bs.wing_id nulls last limit 1) as starts_at,
       (select p.ends_at::text from core.periods p join core.bell_schedules bs on bs.id = p.bell_schedule_id where bs.branch_id = $3 and bs.active and p.kind = 'period' and p.teaching_index = e.period_seq and p.deleted_at is null and (bs.wing_id is null or bs.wing_id = cl.wing_id) order by bs.wing_id nulls last limit 1) as ends_at,
       (select coalesce(time_zone, 'Asia/Kolkata') from core.branches where id = $3) as tz
     from core.timetable_entries e join core.sections se on se.id = e.section_id join core.programmes cl on cl.id = se.programme_id
     left join core.subjects sb on sb.id = e.subject_id left join core.staff s on s.id = e.staff_id left join core.rooms r on r.id = e.room_id
     where e.version_id = $1 and e.deleted_at is null and ${kind === 'teacher' ? 'e.staff_id = $2' : 'e.section_id = $2'}
     order by e.day, e.period_seq`,
    [vid, id, branchId],
  );
  const start = v.effective_from && v.effective_from > today ? v.effective_from : today;
  const until = (ay?.ends_on ?? addDays(start, 180)).replace(/-/g, '');
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.starts_at || !r.ends_at) continue;
    const k = `${r.day}:${r.period_seq}`;
    if (seen.has(k) && kind !== 'teacher') continue;
    seen.add(k);
    let first = start;
    for (let i = 0; i < 7 && isoWeekday(first) !== r.day; i++) first = addDays(first, 1);
    const title = kind === 'teacher' ? `${r.subject ?? r.fixed_label ?? ''} · ${r.section}` : kind === 'parent' ? (r.subject ?? r.fixed_label ?? '') : `${r.subject ?? r.fixed_label ?? ''}${r.teacher ? ` · ${r.teacher}` : ''}`;
    out.push(
      'BEGIN:VEVENT',
      `UID:tt-${vid}-${kind}-${id}-${r.day}-${r.period_seq}@autoed-os`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
      `DTSTART;TZID=${r.tz}:${icsDate(first, r.starts_at)}`,
      `DTEND;TZID=${r.tz}:${icsDate(first, r.ends_at)}`,
      `RRULE:FREQ=WEEKLY;UNTIL=${until}T235959Z`,
      `SUMMARY:${icsText(title)}`,
      ...(r.room && kind !== 'parent' ? [`LOCATION:${icsText(r.room)}`] : []),
      'CATEGORIES:timetable',
      'END:VEVENT',
    );
  }
  return out;
}

export async function timetableIcs(token: string): Promise<string> {
  const parts = token.replace(/\.ics$/, '').split('.');
  if (parts.length !== 4) throw new ForbiddenError();
  const [orgId, kind, id, sig] = parts as [string, 'teacher' | 'section' | 'parent', string, string];
  const want = Buffer.from(icsSig(`${orgId}.${kind}.${id}`));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got) || !['teacher', 'section', 'parent'].includes(kind)) throw new ForbiddenError();
  // signed link, no session: read as the org's OS system actor (only that org, only with the OS product)
  return asSystem(orgId, async (c) => {
    const b =
      kind === 'teacher'
        ? await maybe<{ branch_id: string | null }>(c, `select branch_id from core.staff where id = $1 and org_id = $2`, [id, orgId])
        : await maybe<{ branch_id: string | null }>(c, `select p.branch_id from core.sections se join core.programmes p on p.id = se.programme_id where se.id = $1 and se.org_id = $2`, [id, orgId]);
    if (!b?.branch_id) throw new NotFoundError();
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AutoEd OS//Timetable//EN', 'CALSCALE:GREGORIAN', ...(await lessonEvents(c, kind, id, b.branch_id)), 'END:VCALENDAR'];
    return lines.join('\r\n');
  });
}

// ================================================================ substitution offers
/**
 * Offers the substitution to the best-ranked teacher who has not been asked yet (and is still free). No one left: the
 * period is flagged uncovered and the coordinators are told. Runs in the caller's transaction as the system actor.
 */
export async function offerTop(c: Tx, subId: string, actorId: string | null, staffId?: string | null): Promise<string | null> {
  const s = await one<{ id: string; org_id: string; branch_id: string; date: string; period_seq: number; section_id: string; absent_staff_id: string; status: string; ranked: { staffId: string; rank: number; score?: number }[]; section_name: string; subject_name: string | null }>(
    c,
    `select su.id, su.org_id, su.branch_id, su.date::text, su.period_seq, su.section_id, su.absent_staff_id, su.status, su.ranked, cl.name || ' ' || se.name as section_name, sb.name as subject_name
     from os.substitutions su join core.sections se on se.id = su.section_id join core.programmes cl on cl.id = se.programme_id left join core.subjects sb on sb.id = su.subject_id where su.id = $1`,
    [subId],
  );
  if (s.status === 'assigned' || s.status === 'resolved_other' || s.status === 'cancelled') return null;
  const offers = await q<{ staff_id: string; status: string }>(c, `select staff_id, status from os.substitution_offers where substitution_id = $1 and deleted_at is null`, [subId]);
  // teachers who became busy in this period since the ranking
  const busy = await q<{ id: string }>(c, `select substitute_staff_id as id from os.substitutions where date = $1 and period_seq = $2 and status = 'assigned' and substitute_staff_id is not null`, [s.date, s.period_seq]);
  const next = staffId ?? nextOfferCandidate(s.ranked ?? [], offers.map((o) => ({ staffId: o.staff_id, status: o.status })), [s.absent_staff_id, ...busy.map((b) => b.id)]);
  const settings = await loadSettings(c, s.org_id, s.branch_id);
  if (!next) {
    await c.query(`update os.substitutions set status = 'uncovered' where id = $1 and status = 'suggested'`, [subId]);
    const coords = [...(await staffWithRole(c, s.org_id, 'academic_coordinator', s.branch_id)), ...(await staffWithRole(c, s.org_id, 'vice_principal', s.branch_id))];
    await notify(c, { orgId: s.org_id, branchId: s.branch_id, staffIds: coords, event: 'substitution.uncovered', titleKey: 'notif.substitution.noTaker', vars: { section: s.section_name, period: s.period_seq, date: s.date }, link: `/os/substitution?date=${s.date}`, priority: 'urgent', dedupeKey: `subnotaker:${subId}` });
    return null;
  }
  const r = (s.ranked ?? []).find((x) => x.staffId === next);
  await c.query(`update os.substitution_offers set status = 'withdrawn', responded_at = now() where substitution_id = $1 and status = 'offered'`, [subId]);
  const offer = await insert<{ id: string }>(c, 'os.substitution_offers', {
    org_id: s.org_id,
    branch_id: s.branch_id,
    substitution_id: subId,
    staff_id: next,
    rank: r?.rank ?? null,
    score: r?.score ?? null,
    status: 'offered',
    expires_at: new Date(Date.now() + settings.substitution.offerMinutes * 60000).toISOString(),
    escalated: offers.length > 0,
  });
  await c.query(`update os.substitutions set status = 'suggested' where id = $1 and status = 'uncovered'`, [subId]);
  void actorId;
  await notify(c, { orgId: s.org_id, branchId: s.branch_id, staffIds: [next], event: 'substitution.assigned', titleKey: 'notif.substitution.offer', vars: { section: s.section_name, period: s.period_seq, date: s.date, subject: s.subject_name ?? '' }, link: `/os/substitution?offer=${offer.id}`, priority: 'urgent', data: { offer_id: offer.id, substitution_id: subId } });
  return offer.id;
}

export async function sendOffer(ctx: Ctx, input: { substitution_id: string; staff_id?: string | null }) {
  need(ctx, 'substitution', 'assign');
  return run(ctx, async (c, sys) => {
    const s = await maybe<{ id: string; branch_id: string; status: string }>(c, `select id, branch_id, status from os.substitutions where id = $1`, [input.substitution_id]);
    if (!s || !ctx.branchIds.includes(s.branch_id)) throw new NotFoundError();
    if (s.status === 'assigned' || s.status === 'resolved_other' || s.status === 'cancelled') throw new ConflictError('substitution_closed');
    const id = await sys(() => offerTop(c, s.id, ctx.staffId, input.staff_id ?? null));
    return { offer_id: id };
  });
}

export async function myOffers(ctx: Ctx) {
  // the offered substitution row is not the teacher's yet (RLS shows them only assigned ones): read as the system actor,
  // limited to the signed-in teacher's own offers
  return run(ctx, (c, sys) => sys(() =>
    q(
      c,
      `select o.id, o.status, o.expires_at, o.offered_at, o.rank, su.date::text as date, su.period_seq, cl.name || ' ' || se.name as section_name, sb.name as subject_name, a.full_name as absent_name
       from os.substitution_offers o join os.substitutions su on su.id = o.substitution_id join core.sections se on se.id = su.section_id join core.programmes cl on cl.id = se.programme_id
       left join core.subjects sb on sb.id = su.subject_id join core.staff a on a.id = su.absent_staff_id
       where o.staff_id = $1 and o.deleted_at is null and o.offered_at > now() - interval '14 days' order by (o.status = 'offered') desc, su.date, su.period_seq`,
      [ctx.staffId],
    ),
  ));
}

export async function respondOffer(ctx: Ctx, offerId: string, input: { accept: boolean; reason?: string }) {
  return run(ctx, async (c, sys) => {
    const o = await maybe<{ id: string; staff_id: string; status: string; substitution_id: string; expired: boolean }>(c, `select id, staff_id, status, substitution_id, (expires_at is not null and expires_at < now()) as expired from os.substitution_offers where id = $1 and deleted_at is null`, [offerId]);
    if (!o || o.staff_id !== ctx.staffId) throw new NotFoundError();
    if (o.status !== 'offered') throw new ConflictError('offer_closed');
    if (o.expired) {
      // too late: the offer has already moved on (kept, not an error, so the escalation is saved)
      const next = await sys(async () => {
        await c.query(`update os.substitution_offers set status = 'expired', responded_at = now() where id = $1`, [o.id]);
        return offerTop(c, o.substitution_id, null);
      });
      return { status: 'expired', next_offer_id: next };
    }
    return sys(async () => {
      if (input.accept) {
        await c.query(`update os.substitution_offers set status = 'accepted', responded_at = now() where id = $1`, [o.id]);
        await assignInternal(c, o.substitution_id, 'substitute', ctx.staffId, ctx.staffId);
        return { status: 'accepted', next_offer_id: null };
      }
      await c.query(`update os.substitution_offers set status = 'declined', responded_at = now(), reason = $2 where id = $1`, [o.id, input.reason ?? null]);
      const s = await one<{ org_id: string; branch_id: string }>(c, `select org_id, branch_id from os.substitutions where id = $1`, [o.substitution_id]);
      const settings = await loadSettings(c, s.org_id, s.branch_id);
      const next = settings.substitution.autoEscalate ? await offerTop(c, o.substitution_id, null) : null;
      return { status: 'declined', next_offer_id: next };
    });
  });
}

/** Expired offers go to the next candidate (scheduler, every few minutes, and the coordinator's "check offers" button). */
export async function offersSweep(c: Tx): Promise<number> {
  const rows = await q<{ id: string; substitution_id: string; org_id: string; branch_id: string }>(
    c,
    `update os.substitution_offers set status = 'expired', responded_at = now() where status = 'offered' and expires_at < now() and deleted_at is null returning id, substitution_id, org_id, branch_id`,
  );
  for (const r of rows) {
    const s = await loadSettings(c, r.org_id, r.branch_id);
    if (s.substitution.autoEscalate) await offerTop(c, r.substitution_id, null);
  }
  return rows.length;
}

export async function sweepOffersNow(ctx: Ctx) {
  need(ctx, 'substitution', 'assign');
  return run(ctx, async (c, sys) => ({ expired: await sys(() => offersSweep(c)) }));
}

export async function offersFor(ctx: Ctx, date: string) {
  needModule(ctx, 'substitution');
  return run(ctx, (c) =>
    q(
      c,
      `select o.id, o.substitution_id, o.staff_id, s.full_name as staff_name, o.status, o.rank, o.score, o.offered_at, o.expires_at, o.responded_at, o.reason, o.escalated
       from os.substitution_offers o join os.substitutions su on su.id = o.substitution_id join core.staff s on s.id = o.staff_id
       where su.branch_id = $1 and su.date = $2 and o.deleted_at is null order by o.offered_at`,
      [ctx.branchId, date],
    ),
  );
}

/** Fairness ledger over the term (or a range): substitutions taken against each teacher's fair share. */
export async function ledger(ctx: Ctx, from?: string, to?: string) {
  need(ctx, 'substitution', 'view', 3);
  return run(ctx, async (c) => {
    const ay = await maybe<{ starts_on: string; ends_on: string }>(c, `select starts_on::text, ends_on::text from core.academic_years where (branch_id = $1 or branch_id is null) and is_current and deleted_at is null order by branch_id nulls last limit 1`, [ctx.branchId]);
    const now = localToday(ctx);
    // the whole term by default: substitutions already arranged for the coming days count too
    const end = to ?? ay?.ends_on ?? addDays(now, 60);
    const start = from ?? ay?.starts_on ?? addDays(now, -120);
    const vid = await currentVersionId(c, ctx.branchId, now);
    const rows = await q<{ id: string; full_name: string; max_periods_week: number; taken: number; declined: number; load: number }>(
      c,
      `select s.id, s.full_name, s.max_periods_week,
         (select count(*)::int from os.substitutions su where su.substitute_staff_id = s.id and su.status = 'assigned' and su.date between $2 and $3) as taken,
         (select count(*)::int from os.substitution_offers o where o.staff_id = s.id and o.status = 'declined' and o.offered_at::date between $2 and $3) as declined,
         (select count(distinct (e.day, e.period_seq))::int from core.timetable_entries e where e.version_id = $4 and e.staff_id = s.id and e.deleted_at is null) as load
       from core.staff s where s.branch_id = $1 and s.is_teaching and s.status = 'active' and s.deleted_at is null`,
      [ctx.branchId, start, end, vid],
    );
    const l = fairnessLedger(rows.map((r) => ({ staffId: r.id, name: r.full_name, taken: r.taken, declined: r.declined, teachingLoad: r.load, maxPerWeek: r.max_periods_week })));
    return { from: start, to: end, ...l };
  });
}
