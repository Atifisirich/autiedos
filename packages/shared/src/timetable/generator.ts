/**
 * Timetable generator (PRD 3.1, 5.3): greedy placement with backtracking repair,
 * most-constrained lessons first. Returns the best timetable found plus unplaced periods
 * with reasons and suggested fixes. Pure and deterministic, so it runs in a background job,
 * in tests and on the client alike.
 *
 * Specialty additions (docs/timetable-specialty.md), all optional so existing callers get the same result:
 * elective blocks / ability sets taught in parallel across sections (`blocks`, or allocations sharing a `unitKey`),
 * room capacity (`rooms[].capacity`, `sections[].size`, `allocations[].students`), one room per lesson of a block,
 * subjects barred from slots (`blockedSubjectSlots`, e.g. PE never right after lunch), rooms out of use
 * (`roomUnavailable`), teachers shared with another branch (`teachers[].otherBranch` + `travelPeriods`), a double
 * period that cannot be placed falls back to two singles, and a seeded, deterministic local-search / simulated-annealing
 * pass over the soft preferences of quality.ts (`optimize`).
 */
import { localCostWeights, presetWeights, withRules, type LocalCostWeights, type QualityRules, type QualityWeights } from './quality';

export interface GenSection {
  id: string;
  /** teaching periods per day; a number applies to every day */
  periodsPerDay: number | Record<number, number>;
  classTeacherId?: string | null;
  /** number of students (room capacity checks) */
  size?: number | null;
}

export interface GenAllocation {
  id: string;
  sectionId: string;
  subjectId: string;
  staffId: string;
  periodsPerWeek: number;
  doublePeriods?: number;
  groupKey?: string | null;
  combinedKey?: string | null;
  coTeacherId?: string | null;
  roomType?: string | null;
  isCore?: boolean;
  /** allocations sharing a unitKey are taught at the same time as one lesson (elective block / ability sets) */
  unitKey?: string | null;
  /** students in this lesson (room capacity); default: the section size (combined classes: the sum) */
  students?: number | null;
}

export interface GenTeacher {
  maxPerDay: number;
  maxPerWeek: number;
  unavailable: { day: number; periodSeq: number }[];
  /** slots this teacher teaches at another branch (shared teacher); they and `travelPeriods` around them are blocked */
  otherBranch?: { day: number; periodSeq: number }[];
  /** periods needed to travel between branches (default 1 when otherBranch is set) */
  travelPeriods?: number;
}

/** Elective block or ability sets: every lesson runs at the same time and all the listed sections are busy. */
export interface GenBlock {
  key: string;
  kind?: 'elective' | 'set';
  sectionIds: string[];
  periodsPerWeek: number;
  doublePeriods?: number;
  lessons: { subjectId: string; staffId: string; roomType?: string | null; students?: number | null; isCore?: boolean }[];
}

export interface OptimizeOptions {
  weights?: Partial<QualityWeights>;
  rules?: Partial<QualityRules>;
  /** same seed + same input = same timetable */
  seed?: number;
  /** move attempts (default: 40 per lesson, between 2,000 and 60,000) */
  iterations?: number;
  /** hard stop in ms (default 20,000); the iteration budget normally ends first, which keeps results deterministic */
  timeBudgetMs?: number;
}

export interface GenInput {
  days: number[];
  sections: GenSection[];
  allocations: GenAllocation[];
  teachers: Record<string, GenTeacher>;
  rooms?: { id: string; type: string; capacity?: number | null }[];
  /** sectionId null = every section (e.g. assembly) */
  fixedSlots?: { sectionId: string | null; day: number; periodSeq: number; label: string }[];
  locked?: GenEntry[];
  maxRepairs?: number;
  blocks?: GenBlock[];
  /** hard: a subject is never placed in these slots (day null/omitted = every day) */
  blockedSubjectSlots?: { subjectId: string; day?: number | null; periodSeq: number }[];
  /** hard: a room cannot be used in these slots (day null = every day, periodSeq null = the whole day) */
  roomUnavailable?: { roomId: string; day?: number | null; periodSeq?: number | null }[];
  optimize?: OptimizeOptions;
}

export interface GenEntry {
  day: number;
  periodSeq: number;
  sectionId: string;
  subjectId: string | null;
  staffId: string | null;
  roomId: string | null;
  groupKey: string | null;
  combinedKey: string | null;
  fixedLabel?: string | null;
  locked?: boolean;
}

export type UnplacedReason = 'teacher_week_limit' | 'teacher_day_limit' | 'no_common_free_slot' | 'no_room_of_type' | 'section_full' | 'no_room_capacity';
export type FixSuggestion = 'raise_teacher_limit' | 'assign_another_teacher' | 'add_room' | 'reduce_periods' | 'free_teacher_slots';

export interface Unplaced {
  allocationIds: string[];
  sectionIds: string[];
  subjectIds: string[];
  staffIds: string[];
  periods: number;
  reason: UnplacedReason;
  suggestion: FixSuggestion;
}

export interface GenResult {
  entries: GenEntry[];
  unplaced: Unplaced[];
  score: number;
  stats: { units: number; placed: number; repairs: number; ms: number; optimizeMoves?: number; optimizeIterations?: number; costBefore?: number; costAfter?: number };
}

interface Part {
  sectionId: string;
  subjectId: string;
  staffId: string;
  groupKey: string | null;
  combinedKey: string | null;
  /** index into Unit.roomNeeds (null = no special room) */
  roomIdx: number | null;
}

interface RoomNeed {
  type: string;
  students: number;
}

interface Unit {
  key: string;
  allocIds: string[];
  sections: string[];
  staff: string[];
  parts: Part[];
  len: 1 | 2;
  roomNeeds: RoomNeed[];
  isCore: boolean;
  subjects: string[];
}

interface Placement {
  day: number;
  p: number;
  roomIds: (string | null)[];
}

/** Expands elective blocks / ability sets into allocations sharing a unitKey (one entry per section and lesson). */
export function expandBlocks(blocks: GenBlock[], sections: GenSection[]): GenAllocation[] {
  const size = new Map(sections.map((s) => [s.id, s.size ?? 0]));
  const out: GenAllocation[] = [];
  for (const b of blocks) {
    const students = b.sectionIds.reduce((n, s) => n + (size.get(s) ?? 0), 0);
    b.lessons.forEach((l, i) => {
      for (const s of b.sectionIds) {
        out.push({
          id: `blk:${b.key}:${i}:${s}`,
          sectionId: s,
          subjectId: l.subjectId,
          staffId: l.staffId,
          periodsPerWeek: b.periodsPerWeek,
          doublePeriods: b.doublePeriods ?? 0,
          unitKey: `blk:${b.key}`,
          groupKey: `blk:${b.key}`,
          combinedKey: `blk:${b.key}:${i}`,
          roomType: l.roomType ?? null,
          students: l.students ?? (students ? Math.ceil(students / Math.max(1, b.lessons.length)) : null),
          isCore: l.isCore ?? true,
        });
      }
    });
  }
  return out;
}

/** mulberry32: small, fast, seedable. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateTimetable(inputIn: GenInput): GenResult {
  const t0 = Date.now();
  const input: GenInput = inputIn.blocks?.length ? { ...inputIn, allocations: [...inputIn.allocations, ...expandBlocks(inputIn.blocks, inputIn.sections)] } : inputIn;
  const sectionMap = new Map(input.sections.map((s) => [s.id, s]));
  const ppd = (sec: string, day: number): number => {
    const s = sectionMap.get(sec);
    if (!s) return 0;
    return typeof s.periodsPerDay === 'number' ? s.periodsPerDay : s.periodsPerDay[day] ?? 0;
  };
  const maxP = Math.max(1, ...input.sections.flatMap((s) => input.days.map((d) => ppd(s.id, d))));
  const teacher = (id: string): GenTeacher => input.teachers[id] ?? { maxPerDay: 99, maxPerWeek: 999, unavailable: [] };
  const rooms = input.rooms ?? [];

  // ---------------------------------------------------------------- occupancy state
  const secBusy = new Map<string, string>();
  const staffBusy = new Map<string, string>();
  const roomBusy = new Map<string, string>();
  const staffDay = new Map<string, number>();
  const staffWeek = new Map<string, number>();
  const secDaySubj = new Map<string, number>();
  const fixed = new Set<string>();
  const unavailable = new Set<string>();
  for (const [id, t] of Object.entries(input.teachers)) {
    for (const u of t.unavailable) unavailable.add(`${id}|${u.day}|${u.periodSeq}`);
    // shared teacher: the slots at the other branch and the travel time around them
    const travel = t.otherBranch?.length ? Math.max(0, t.travelPeriods ?? 1) : 0;
    for (const o of t.otherBranch ?? []) for (let p = o.periodSeq - travel; p <= o.periodSeq + travel; p++) unavailable.add(`${id}|${o.day}|${p}`);
  }
  const barred = new Set<string>();
  for (const b of input.blockedSubjectSlots ?? []) barred.add(`${b.subjectId}|${b.day ?? '*'}|${b.periodSeq}`);
  const isBarred = (subj: string, day: number, p: number) => barred.has(`${subj}|${day}|${p}`) || barred.has(`${subj}|*|${p}`);
  for (const f of input.fixedSlots ?? []) {
    const secs = f.sectionId ? [f.sectionId] : input.sections.map((s) => s.id);
    for (const s of secs) fixed.add(`${s}|${f.day}|${f.periodSeq}`);
  }
  for (const ru of input.roomUnavailable ?? []) {
    for (const d of ru.day ? [ru.day] : input.days) for (let p = ru.periodSeq ?? 1; p <= (ru.periodSeq ?? maxP); p++) roomBusy.set(`${ru.roomId}|${d}|${p}`, 'locked');
  }

  const entries: GenEntry[] = [];
  for (const f of input.fixedSlots ?? []) {
    const secs = f.sectionId ? [f.sectionId] : input.sections.map((s) => s.id);
    for (const s of secs) {
      if (f.periodSeq <= ppd(s, f.day)) entries.push({ day: f.day, periodSeq: f.periodSeq, sectionId: s, subjectId: null, staffId: null, roomId: null, groupKey: null, combinedKey: null, fixedLabel: f.label, locked: true });
    }
  }

  // Locked entries are kept and consume allocation periods.
  const lockedCount = new Map<string, number>();
  const lockedStaffSlot = new Set<string>();
  for (const e of input.locked ?? []) {
    entries.push({ ...e, locked: true });
    secBusy.set(`${e.sectionId}|${e.day}|${e.periodSeq}`, 'locked');
    if (e.staffId) {
      staffBusy.set(`${e.staffId}|${e.day}|${e.periodSeq}`, 'locked');
      // a combined / block lesson counts once for the teacher
      const sk = `${e.staffId}|${e.day}|${e.periodSeq}`;
      if (!lockedStaffSlot.has(sk)) {
        lockedStaffSlot.add(sk);
        staffDay.set(`${e.staffId}|${e.day}`, (staffDay.get(`${e.staffId}|${e.day}`) ?? 0) + 1);
        staffWeek.set(e.staffId, (staffWeek.get(e.staffId) ?? 0) + 1);
      }
    }
    if (e.roomId) roomBusy.set(`${e.roomId}|${e.day}|${e.periodSeq}`, 'locked');
    if (e.subjectId) {
      const k = `${e.sectionId}|${e.day}|${e.subjectId}`;
      secDaySubj.set(k, (secDaySubj.get(k) ?? 0) + 1);
      const ak = `${e.sectionId}|${e.subjectId}|${e.staffId}`;
      lockedCount.set(ak, (lockedCount.get(ak) ?? 0) + 1);
    }
  }

  // ---------------------------------------------------------------- build units
  const units: Unit[] = [];
  const used = new Set<string>();
  const groups: GenAllocation[][] = [];
  const byUnit = new Map<string, GenAllocation[]>();
  const byCombined = new Map<string, GenAllocation[]>();
  const bySplit = new Map<string, GenAllocation[]>();
  for (const a of input.allocations) {
    if (a.unitKey) byUnit.set(a.unitKey, [...(byUnit.get(a.unitKey) ?? []), a]);
    else if (a.combinedKey) byCombined.set(a.combinedKey, [...(byCombined.get(a.combinedKey) ?? []), a]);
    else if (a.groupKey) bySplit.set(`${a.sectionId}|${a.groupKey}`, [...(bySplit.get(`${a.sectionId}|${a.groupKey}`) ?? []), a]);
  }
  for (const g of [...byUnit.values(), ...byCombined.values(), ...bySplit.values()]) {
    groups.push(g);
    g.forEach((a) => used.add(a.id));
  }
  for (const a of input.allocations) if (!used.has(a.id)) groups.push([a]);

  let ukey = 0;
  for (const g of groups) {
    const first = g[0]!;
    const remaining = Math.max(
      0,
      Math.max(...g.map((a) => a.periodsPerWeek)) - Math.min(...g.map((a) => lockedCount.get(`${a.sectionId}|${a.subjectId}|${a.staffId}`) ?? 0)),
    );
    const doubles = Math.min(Math.floor(remaining / 2), Math.max(...g.map((a) => a.doublePeriods ?? 0)));
    const parts: Part[] = [];
    const isUnit = !!first.unitKey;
    const isSplit = !isUnit && !first.combinedKey && !!first.groupKey;
    // rooms: a block needs one room per lesson (combined key) that names a room type; any other group shares one room
    const roomNeeds: RoomNeed[] = [];
    const needIdx = new Map<string, number>();
    const studentsOf = (a: GenAllocation) => a.students ?? sectionMap.get(a.sectionId)?.size ?? 0;
    if (isUnit) {
      for (const a of g) {
        if (!a.roomType) continue;
        const rk = a.combinedKey ?? a.id;
        if (!needIdx.has(rk)) {
          needIdx.set(rk, roomNeeds.length);
          roomNeeds.push({ type: a.roomType, students: studentsOf(a) });
        }
      }
    } else {
      const rt = g.find((a) => a.roomType)?.roomType;
      if (rt) {
        const seen = new Set<string>();
        let students = 0;
        for (const a of g) {
          if (a.students != null) students = Math.max(students, a.students);
          else if (!seen.has(a.sectionId)) {
            seen.add(a.sectionId);
            const sz = sectionMap.get(a.sectionId)?.size ?? 0;
            students = first.combinedKey ? students + sz : Math.max(students, sz);
          }
        }
        roomNeeds.push({ type: rt, students });
      }
    }
    const roomIdxOf = (a: GenAllocation): number | null => (isUnit ? (a.roomType ? needIdx.get(a.combinedKey ?? a.id) ?? null : null) : roomNeeds.length ? 0 : null);
    for (const a of g) {
      const gk = isUnit ? a.groupKey ?? `unit:${a.unitKey}` : isSplit ? `split:${a.sectionId}:${a.groupKey}` : a.coTeacherId ? `co:${a.id}` : null;
      const ri = roomIdxOf(a);
      parts.push({ sectionId: a.sectionId, subjectId: a.subjectId, staffId: a.staffId, groupKey: gk, combinedKey: a.combinedKey ?? null, roomIdx: ri });
      if (a.coTeacherId) parts.push({ sectionId: a.sectionId, subjectId: a.subjectId, staffId: a.coTeacherId, groupKey: gk, combinedKey: a.combinedKey ?? null, roomIdx: ri });
    }
    const base = {
      allocIds: g.map((a) => a.id),
      sections: [...new Set(g.map((a) => a.sectionId))],
      staff: [...new Set(parts.map((p) => p.staffId))],
      parts,
      roomNeeds,
      isCore: g.some((a) => a.isCore !== false),
      subjects: [...new Set(g.map((a) => a.subjectId))],
    };
    for (let i = 0; i < doubles; i++) units.push({ ...base, key: `u${ukey++}`, len: 2 });
    for (let i = 0; i < remaining - doubles * 2; i++) units.push({ ...base, key: `u${ukey++}`, len: 1 });
  }

  // ---------------------------------------------------------------- feasibility & scoring
  const roomsOfType = (type: string) => rooms.filter((r) => r.type === type);
  const roomCache = new Map<string, { id: string; type: string; capacity?: number | null }[]>();
  /** rooms of the need's type that hold its students, smallest first (stable: input order among equals) */
  const roomsFor = (need: RoomNeed) => {
    const k = `${need.type}|${need.students}`;
    let l = roomCache.get(k);
    if (!l) {
      l = roomsOfType(need.type)
        .filter((r) => r.capacity == null || !need.students || r.capacity >= need.students)
        .sort((a, b) => (a.capacity ?? Infinity) - (b.capacity ?? Infinity));
      roomCache.set(k, l);
    }
    return l;
  };

  function blockers(u: Unit, day: number, p: number): { ok: boolean; hard: boolean; conflicts: Set<string>; limit: boolean } {
    const conflicts = new Set<string>();
    let hard = false;
    let limit = false;
    for (let i = 0; i < u.len; i++) {
      const pp = p + i;
      for (const s of u.sections) {
        if (pp > ppd(s, day)) return { ok: false, hard: true, conflicts, limit };
        if (fixed.has(`${s}|${day}|${pp}`)) hard = true;
        const occ = secBusy.get(`${s}|${day}|${pp}`);
        if (occ === 'locked') hard = true;
        else if (occ) conflicts.add(occ);
      }
      if (barred.size && u.subjects.some((x) => isBarred(x, day, pp))) hard = true;
      for (const st of u.staff) {
        if (unavailable.has(`${st}|${day}|${pp}`)) hard = true;
        const occ = staffBusy.get(`${st}|${day}|${pp}`);
        if (occ === 'locked') hard = true;
        else if (occ) conflicts.add(occ);
      }
    }
    for (const st of u.staff) {
      const t = teacher(st);
      if ((staffDay.get(`${st}|${day}`) ?? 0) + u.len > t.maxPerDay) limit = true;
      if ((staffWeek.get(st) ?? 0) + u.len > t.maxPerWeek) limit = true;
    }
    return { ok: !hard && !limit && conflicts.size === 0, hard, conflicts, limit };
  }

  /** Rooms for every need of the unit (best fit by capacity), or undefined when one cannot be found. */
  function pickRoom(u: Unit, day: number, p: number): (string | null)[] | undefined {
    if (!u.roomNeeds.length) return [];
    const chosen: (string | null)[] = [];
    for (const need of u.roomNeeds) {
      let got: string | null = null;
      for (const r of roomsFor(need)) {
        if (chosen.includes(r.id)) continue;
        let free = true;
        for (let i = 0; i < u.len; i++) if (roomBusy.has(`${r.id}|${day}|${p + i}`)) free = false;
        if (free) {
          got = r.id;
          break;
        }
      }
      if (!got) return undefined;
      chosen.push(got);
    }
    return chosen;
  }

  function score(u: Unit, day: number, p: number): number {
    let sc = 0;
    sc += u.isCore ? p * 2 : (maxP - p) * 0.5;
    for (const s of u.sections) {
      for (const subj of u.subjects) {
        const already = secDaySubj.get(`${s}|${day}|${subj}`) ?? 0;
        if (already > 0) sc += u.len === 2 ? 80 : 50;
      }
      const ct = sectionMap.get(s)?.classTeacherId;
      if (p === 1 && ct) sc += u.staff.includes(ct) ? -20 : 5;
    }
    for (const st of u.staff) sc += (staffDay.get(`${st}|${day}`) ?? 0) * 3;
    return sc;
  }

  const placement = new Map<string, Placement>();
  const unitByKey = new Map(units.map((u) => [u.key, u]));

  function place(u: Unit, day: number, p: number, roomIds: (string | null)[]) {
    for (let i = 0; i < u.len; i++) {
      for (const s of u.sections) secBusy.set(`${s}|${day}|${p + i}`, u.key);
      for (const st of u.staff) staffBusy.set(`${st}|${day}|${p + i}`, u.key);
      for (const roomId of roomIds) if (roomId) roomBusy.set(`${roomId}|${day}|${p + i}`, u.key);
    }
    for (const st of u.staff) {
      staffDay.set(`${st}|${day}`, (staffDay.get(`${st}|${day}`) ?? 0) + u.len);
      staffWeek.set(st, (staffWeek.get(st) ?? 0) + u.len);
    }
    for (const s of u.sections) for (const subj of u.subjects) secDaySubj.set(`${s}|${day}|${subj}`, (secDaySubj.get(`${s}|${day}|${subj}`) ?? 0) + 1);
    placement.set(u.key, { day, p, roomIds });
  }

  function unplace(u: Unit) {
    const pl = placement.get(u.key);
    if (!pl) return;
    for (let i = 0; i < u.len; i++) {
      for (const s of u.sections) secBusy.delete(`${s}|${pl.day}|${pl.p + i}`);
      for (const st of u.staff) staffBusy.delete(`${st}|${pl.day}|${pl.p + i}`);
      for (const roomId of pl.roomIds) if (roomId) roomBusy.delete(`${roomId}|${pl.day}|${pl.p + i}`);
    }
    for (const st of u.staff) {
      staffDay.set(`${st}|${pl.day}`, (staffDay.get(`${st}|${pl.day}`) ?? 0) - u.len);
      staffWeek.set(st, (staffWeek.get(st) ?? 0) - u.len);
    }
    for (const s of u.sections) for (const subj of u.subjects) secDaySubj.set(`${s}|${pl.day}|${subj}`, (secDaySubj.get(`${s}|${pl.day}|${subj}`) ?? 0) - 1);
    placement.delete(u.key);
  }

  function bestSlot(u: Unit): { day: number; p: number; roomIds: (string | null)[] } | null {
    let best: { day: number; p: number; roomIds: (string | null)[]; sc: number } | null = null;
    for (const day of input.days) {
      for (let p = 1; p <= maxP; p++) {
        if (!blockers(u, day, p).ok) continue;
        const roomIds = pickRoom(u, day, p);
        if (roomIds === undefined) continue;
        const sc = score(u, day, p);
        if (!best || sc < best.sc) best = { day, p, roomIds, sc };
      }
    }
    return best;
  }

  function domainSize(u: Unit): number {
    let n = 0;
    for (const day of input.days) for (let p = 1; p <= maxP; p++) if (blockers(u, day, p).ok) n++;
    return n;
  }

  // Most constrained first: smallest domain, double periods, busiest teachers.
  const teacherLoad = new Map<string, number>();
  for (const u of units) for (const st of u.staff) teacherLoad.set(st, (teacherLoad.get(st) ?? 0) + u.len);
  const order = units
    .map((u) => ({ u, d: domainSize(u), l: Math.max(...u.staff.map((s) => teacherLoad.get(s) ?? 0)) }))
    .sort((a, b) => a.d - b.d || b.u.len - a.u.len || b.u.sections.length - a.u.sections.length || b.l - a.l || a.u.key.localeCompare(b.u.key))
    .map((x) => x.u);

  const failed: Unit[] = [];
  let repairs = 0;
  const maxRepairs = input.maxRepairs ?? 4000;

  const queue = [...order];
  while (queue.length) {
    const u = queue.shift()!;
    const slot = bestSlot(u);
    if (slot) {
      place(u, slot.day, slot.p, slot.roomIds);
      continue;
    }
    // Backtracking repair: displace up to two unlocked lessons, place u, re-place them.
    let fixedIt = false;
    outer: for (const day of input.days) {
      for (let p = 1; p <= maxP; p++) {
        if (repairs >= maxRepairs) break outer;
        const b = blockers(u, day, p);
        if (b.hard || b.limit || b.conflicts.size === 0 || b.conflicts.size > 2) continue;
        repairs++;
        const displaced = [...b.conflicts].map((k) => unitByKey.get(k)!).filter(Boolean);
        const prev = displaced.map((d) => ({ d, pl: placement.get(d.key)! }));
        displaced.forEach(unplace);
        const roomIds = pickRoom(u, day, p);
        if (roomIds === undefined || !blockers(u, day, p).ok) {
          prev.forEach(({ d, pl }) => place(d, pl.day, pl.p, pl.roomIds));
          continue;
        }
        place(u, day, p, roomIds);
        const replaced: Unit[] = [];
        let all = true;
        for (const d of displaced) {
          const s2 = bestSlot(d);
          if (!s2) {
            all = false;
            break;
          }
          place(d, s2.day, s2.p, s2.roomIds);
          replaced.push(d);
        }
        if (all) {
          fixedIt = true;
          break outer;
        }
        replaced.forEach(unplace);
        unplace(u);
        prev.forEach(({ d, pl }) => place(d, pl.day, pl.p, pl.roomIds));
      }
    }
    if (fixedIt) continue;
    // A double period that cannot go anywhere is taught as two single periods rather than not at all.
    if (u.len === 2) {
      const a: Unit = { ...u, key: `${u.key}a`, len: 1 };
      const b: Unit = { ...u, key: `${u.key}b`, len: 1 };
      units.splice(units.indexOf(u), 1, a, b);
      unitByKey.delete(u.key);
      unitByKey.set(a.key, a);
      unitByKey.set(b.key, b);
      queue.unshift(a, b);
      continue;
    }
    failed.push(u);
  }

  // ---------------------------------------------------------------- optimise (soft preferences)
  let opt: { moves: number; iterations: number; before: number; after: number } | null = null;
  if (input.optimize) {
    const o = input.optimize;
    const w = presetWeights('cbse', o.weights ?? null);
    opt = optimize(localCostWeights(w), withRules(o.rules), o);
  }

  /**
   * Local search with simulated annealing: move one lesson to another legal slot, or swap two lessons of a class, and
   * keep the change when the local cost (quality.ts localCostWeights over the affected class-days and teacher-days)
   * goes down, or with a falling probability when it goes up. Hard rules are never broken (blockers + rooms).
   */
  function optimize(cw: LocalCostWeights, rules: QualityRules, o: OptimizeOptions) {
    const rnd = seededRandom(o.seed ?? 1);
    const movable = units.filter((u) => placement.has(u.key));
    if (!movable.length) return { moves: 0, iterations: 0, before: 0, after: 0 };
    const iterations = o.iterations ?? Math.max(2000, Math.min(60000, movable.length * 40));
    const deadline = t0 + (o.timeBudgetMs ?? 20000);
    const heavy = new Set(rules.heavySubjectIds);
    const pe = new Set(rules.peSubjectIds);
    const lunchSlot = rules.lunchAfter === null ? -1 : rules.lunchAfter + 1;
    const otherDays = new Map<string, Set<number>>();
    for (const [id, t] of Object.entries(input.teachers)) if (t.otherBranch?.length) otherDays.set(id, new Set(t.otherBranch.map((x) => x.day)));

    const sectionDayCost = (s: string, day: number): number => {
      const n = ppd(s, day);
      let c = 0;
      const seenSubj = new Map<string, number>();
      let prevKey = '';
      for (let p = 1; p <= n; p++) {
        const k = secBusy.get(`${s}|${day}|${p}`);
        if (!k || k === 'locked') {
          prevKey = '';
          continue;
        }
        const u = unitByKey.get(k);
        if (!u) continue;
        if (u.isCore && p > rules.coreBefore) c += cw.coreLate * (p - rules.coreBefore);
        if (p === n && u.subjects.some((x) => (heavy.size ? heavy.has(x) : u.isCore))) c += cw.heavyLast;
        if (p === lunchSlot && u.subjects.some((x) => pe.has(x))) c += cw.peAfterLunch;
        if (p === 1) {
          const ct = sectionMap.get(s)?.classTeacherId;
          if (ct && !u.staff.includes(ct)) c += cw.ctFirst;
        }
        if (k !== prevKey) for (const subj of u.subjects) seenSubj.set(subj, (seenSubj.get(subj) ?? 0) + 1);
        prevKey = k;
      }
      for (const v of seenSubj.values()) if (v > 1) c += cw.repeat * (v - 1);
      return c;
    };
    const staffDayCost = (st: string, day: number): number => {
      let first = 0;
      let last = 0;
      let n = 0;
      let run = 0;
      let over = 0;
      for (let p = 1; p <= maxP; p++) {
        if (staffBusy.has(`${st}|${day}|${p}`)) {
          if (!first) first = p;
          last = p;
          n++;
          run++;
          if (run > rules.maxConsecutive) over++;
        } else run = 0;
      }
      if (!n) return 0;
      let c = cw.gap * (last - first + 1 - n) + cw.consecutive * over + cw.balance * n * n;
      if (otherDays.get(st)?.has(day)) c += cw.travel;
      return c;
    };
    const costOf = (secs: string[], staff: string[], days: number[]) => {
      let c = 0;
      for (const d of days) {
        for (const s of secs) c += sectionDayCost(s, d);
        for (const st of staff) c += staffDayCost(st, d);
      }
      return c;
    };
    const total = () => {
      let c = 0;
      for (const d of input.days) {
        for (const s of input.sections) c += sectionDayCost(s.id, d);
        for (const st of Object.keys(input.teachers)) c += staffDayCost(st, d);
      }
      return c;
    };
    const before = total();
    let moves = 0;
    let it = 0;
    const T0 = 4;
    const T1 = 0.02;
    for (; it < iterations; it++) {
      if ((it & 255) === 0 && Date.now() > deadline) break;
      const temp = T0 * Math.pow(T1 / T0, it / iterations);
      const u = movable[Math.floor(rnd() * movable.length)]!;
      const from = placement.get(u.key)!;
      const day = input.days[Math.floor(rnd() * input.days.length)]!;
      const p = 1 + Math.floor(rnd() * Math.max(1, maxP - u.len + 1));
      if (day === from.day && p === from.p) continue;
      const days = day === from.day ? [day] : [from.day, day];
      // Try a plain move first; if the class is busy there with a lesson of the same length, try a swap.
      const occ = u.sections.length === 1 ? secBusy.get(`${u.sections[0]}|${day}|${p}`) : undefined;
      const v = occ && occ !== 'locked' ? unitByKey.get(occ) : undefined;
      const swap = !!v && v !== u && v.len === u.len && placement.get(v.key)?.p === p && v.sections.length === 1;
      const secs = swap ? [...new Set([...u.sections, ...v!.sections])] : u.sections;
      const staff = swap ? [...new Set([...u.staff, ...v!.staff])] : u.staff;
      const c0 = costOf(secs, staff, days);
      if (swap) {
        const vFrom = placement.get(v!.key)!;
        unplace(u);
        unplace(v!);
        let ok = false;
        if (blockers(u, day, p).ok) {
          const ru = pickRoom(u, day, p);
          if (ru !== undefined) {
            place(u, day, p, ru);
            if (blockers(v!, from.day, from.p).ok) {
              const rv = pickRoom(v!, from.day, from.p);
              if (rv !== undefined) {
                place(v!, from.day, from.p, rv);
                ok = true;
              }
            }
            if (!ok) unplace(u);
          }
        }
        if (!ok) {
          place(v!, vFrom.day, vFrom.p, vFrom.roomIds);
          place(u, from.day, from.p, from.roomIds);
          continue;
        }
        const c1 = costOf(secs, staff, days);
        if (c1 <= c0 || rnd() < Math.exp((c0 - c1) / temp)) {
          if (c1 !== c0) moves++;
          continue;
        }
        unplace(u);
        unplace(v!);
        place(v!, vFrom.day, vFrom.p, vFrom.roomIds);
        place(u, from.day, from.p, from.roomIds);
        continue;
      }
      unplace(u);
      if (!blockers(u, day, p).ok) {
        place(u, from.day, from.p, from.roomIds);
        continue;
      }
      const r = pickRoom(u, day, p);
      if (r === undefined) {
        place(u, from.day, from.p, from.roomIds);
        continue;
      }
      place(u, day, p, r);
      const c1 = costOf(secs, staff, days);
      if (c1 <= c0 || rnd() < Math.exp((c0 - c1) / temp)) {
        if (c1 !== c0) moves++;
        continue;
      }
      unplace(u);
      place(u, from.day, from.p, from.roomIds);
    }
    return { moves, iterations: it, before: Math.round(before), after: Math.round(total()) };
  }

  // ---------------------------------------------------------------- output
  for (const u of units) {
    const pl = placement.get(u.key);
    if (!pl) continue;
    for (let i = 0; i < u.len; i++) {
      for (const part of u.parts) {
        entries.push({ day: pl.day, periodSeq: pl.p + i, sectionId: part.sectionId, subjectId: part.subjectId, staffId: part.staffId, roomId: part.roomIdx === null ? null : pl.roomIds[part.roomIdx] ?? null, groupKey: part.groupKey, combinedKey: part.combinedKey });
      }
    }
  }

  const unplacedMap = new Map<string, Unplaced>();
  for (const u of failed) {
    const reason = diagnose(u);
    const k = `${u.allocIds.join(',')}|${reason}`;
    const prev = unplacedMap.get(k);
    if (prev) prev.periods += u.len;
    else
      unplacedMap.set(k, {
        allocationIds: u.allocIds,
        sectionIds: u.sections,
        subjectIds: u.subjects,
        staffIds: u.staff,
        periods: u.len,
        reason,
        suggestion: SUGGEST[reason],
      });
  }

  function diagnose(u: Unit): UnplacedReason {
    for (const st of u.staff) if ((staffWeek.get(st) ?? 0) + u.len > teacher(st).maxPerWeek) return 'teacher_week_limit';
    if (u.roomNeeds.some((n) => roomsOfType(n.type).length === 0)) return 'no_room_of_type';
    if (u.roomNeeds.some((n) => roomsFor(n).length === 0)) return 'no_room_capacity';
    let sectionFree = false;
    let commonFree = false;
    let dayLimited = false;
    for (const day of input.days)
      for (let p = 1; p <= maxP; p++) {
        const b = blockers(u, day, p);
        const secOk = u.sections.every((s) => {
          for (let i = 0; i < u.len; i++) if (p + i > ppd(s, day) || secBusy.has(`${s}|${day}|${p + i}`) || fixed.has(`${s}|${day}|${p + i}`)) return false;
          return true;
        });
        if (secOk) sectionFree = true;
        if (secOk && b.conflicts.size === 0 && !b.hard) {
          if (b.limit) dayLimited = true;
          else commonFree = true;
        }
      }
    if (!sectionFree) return 'section_full';
    if (dayLimited && !commonFree) return 'teacher_day_limit';
    if (commonFree && u.roomNeeds.length) return 'no_room_of_type';
    return 'no_common_free_slot';
  }

  const unplaced = [...unplacedMap.values()];
  const placedUnits = units.filter((u) => placement.has(u.key));
  const totalScore = placedUnits.reduce((s, u) => {
    const pl = placement.get(u.key)!;
    return s + score(u, pl.day, pl.p);
  }, 0);
  return {
    entries,
    unplaced,
    score: Math.round(totalScore + unplaced.reduce((s, x) => s + x.periods * 1000, 0)),
    stats: {
      units: units.length,
      placed: placedUnits.length,
      repairs,
      ms: Date.now() - t0,
      ...(opt ? { optimizeMoves: opt.moves, optimizeIterations: opt.iterations, costBefore: opt.before, costAfter: opt.after } : {}),
    },
  };
}

const SUGGEST: Record<UnplacedReason, FixSuggestion> = {
  teacher_week_limit: 'raise_teacher_limit',
  teacher_day_limit: 'raise_teacher_limit',
  no_common_free_slot: 'assign_another_teacher',
  no_room_of_type: 'add_room',
  section_full: 'reduce_periods',
  no_room_capacity: 'add_room',
};
