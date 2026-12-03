/**
 * What-if scenarios on a published timetable (docs/timetable-specialty.md): teacher on leave, a new section, a new bell
 * schedule, a room out of use. Each returns what breaks and repair options with their quality change, without touching
 * live data (the caller decides what to save). Pure and deterministic.
 */
import { diffTimetables } from './diff';
import { generateTimetable, type GenEntry, type GenInput, type Unplaced } from './generator';
import { scoreTimetable, type QualityReport, type QualityRules, type QualityWeights } from './quality';
import { applyRules, weeklyCapacity, weeklyDemand, withDayPattern } from './structures';

export type Scenario =
  | { kind: 'teacher_leave'; staffId: string; days: number[]; occurrences?: number }
  | { kind: 'add_section'; sectionId: string; cloneOf: string; size?: number | null }
  | { kind: 'bell_change'; periodsPerDay: Record<number, number> }
  | { kind: 'room_unavailable'; roomId: string; day?: number | null; periodSeq?: number | null };

export type RepairKey = 'substitute_cover' | 'reshuffle' | 'drop_periods' | 'keep_and_place' | 'full_regenerate' | 'swap_room' | 'move_lessons';

export interface RepairOption {
  key: RepairKey;
  entries: GenEntry[];
  unplaced: Unplaced[];
  /** lesson periods (per week) that would not be taught */
  uncovered: number;
  quality: QualityReport;
  /** quality points against the current timetable (+ = better) */
  delta: number;
  /** lessons that change (moved, other teacher / room, added, removed) */
  changes: number;
}

export interface ScenarioImpact {
  /** current lessons that can no longer happen as they are */
  broken: GenEntry[];
  brokenBySection: Record<string, number>;
  affectedStaff: string[];
  /** teachers whose weekly demand would exceed their limit */
  overloads: { staffId: string; demand: number; max: number }[];
  /** sections that need more periods than the week has */
  overfull: { sectionId: string; demand: number; capacity: number }[];
  /** the leave covers this many dates (teacher_leave) */
  occurrences: number;
}

export interface WhatIfResult {
  scenario: Scenario;
  impact: ScenarioImpact;
  baseQuality: QualityReport;
  options: RepairOption[];
}

export interface WhatIfOptions {
  weights: QualityWeights;
  rules?: Partial<QualityRules> | null;
  seed?: number;
  iterations?: number;
}

const lessons = (es: GenEntry[]) => es.filter((e) => !e.fixedLabel && e.subjectId);
const key = (e: GenEntry) => `${e.sectionId}|${e.day}|${e.periodSeq}|${e.subjectId}|${e.staffId}|${e.roomId}`;

export function simulateScenario(inputIn: GenInput, current: GenEntry[], scenario: Scenario, o: WhatIfOptions): WhatIfResult {
  const input = applyRules(inputIn, o.rules);
  const baseQuality = scoreTimetable(input, current, o.weights, o.rules);
  const cur = lessons(current);
  const option = (k: RepairKey, inp: GenInput, entries: GenEntry[], unplaced: Unplaced[], uncovered: number): RepairOption => {
    const quality = scoreTimetable(inp, entries, o.weights, o.rules);
    return { key: k, entries, unplaced, uncovered, quality, delta: Math.round((quality.total - baseQuality.total) * 10) / 10, changes: diffTimetables(current, entries).total };
  };
  /** keeps every current lesson except `broken`, places what is missing (only those move) */
  const keepAndPlace = (k: RepairKey, inp: GenInput, broken: GenEntry[]) => {
    const drop = new Set(broken.map(key));
    const res = generateTimetable({ ...inp, locked: cur.filter((e) => !drop.has(key(e))).map((e) => ({ ...e, locked: true })) });
    return option(k, inp, res.entries, res.unplaced, res.unplaced.reduce((n, u) => n + u.periods, 0));
  };
  const regenerate = (inp: GenInput) => {
    const res = generateTimetable({ ...inp, optimize: { weights: o.weights, rules: o.rules ?? undefined, seed: o.seed ?? 1, iterations: o.iterations } });
    return option('full_regenerate', inp, res.entries, res.unplaced, res.unplaced.reduce((n, u) => n + u.periods, 0));
  };
  const impact = (broken: GenEntry[], inp: GenInput, occurrences = 1): ScenarioImpact => {
    const brokenBySection: Record<string, number> = {};
    for (const e of broken) brokenBySection[e.sectionId] = (brokenBySection[e.sectionId] ?? 0) + 1;
    const demand = new Map<string, number>();
    const seen = new Set<string>();
    for (const a of inp.allocations) {
      const g = a.unitKey ?? a.combinedKey ?? a.id;
      for (const st of [a.staffId, a.coTeacherId].filter((x): x is string => !!x)) {
        if (seen.has(`${st}|${g}`)) continue;
        seen.add(`${st}|${g}`);
        demand.set(st, (demand.get(st) ?? 0) + a.periodsPerWeek);
      }
    }
    const overloads = [...demand.entries()]
      .filter(([st, d]) => inp.teachers[st] && d > inp.teachers[st]!.maxPerWeek)
      .map(([staffId, d]) => ({ staffId, demand: d, max: inp.teachers[staffId]!.maxPerWeek }));
    const overfull = [...weeklyDemand(inp).entries()].map(([sectionId, d]) => ({ sectionId, demand: d, capacity: weeklyCapacity(inp, sectionId) })).filter((x) => x.demand > x.capacity);
    return { broken, brokenBySection, affectedStaff: [...new Set(broken.map((e) => e.staffId).filter((x): x is string => !!x))], overloads, overfull, occurrences };
  };

  let options: RepairOption[] = [];
  let imp: ScenarioImpact;
  if (scenario.kind === 'teacher_leave') {
    const days = new Set(scenario.days);
    const broken = cur.filter((e) => e.staffId === scenario.staffId && days.has(e.day));
    imp = impact(broken, input, scenario.occurrences ?? 1);
    // a) substitutes for each period (continuity drops, nothing moves)
    const busy = new Set(cur.filter((e) => e.staffId).map((e) => `${e.staffId}|${e.day}|${e.periodSeq}`));
    const dayLoad = new Map<string, number>();
    for (const e of cur) if (e.staffId) dayLoad.set(`${e.staffId}|${e.day}`, (dayLoad.get(`${e.staffId}|${e.day}`) ?? 0) + 1);
    const subjOf = new Map<string, Set<string>>();
    const secOf = new Map<string, Set<string>>();
    for (const a of input.allocations) {
      subjOf.set(a.staffId, (subjOf.get(a.staffId) ?? new Set()).add(a.subjectId));
      secOf.set(a.staffId, (secOf.get(a.staffId) ?? new Set()).add(a.sectionId));
    }
    const unavailable = new Set(Object.entries(input.teachers).flatMap(([id, t]) => t.unavailable.map((u) => `${id}|${u.day}|${u.periodSeq}`)));
    const bk = new Set(broken.map(key));
    let uncovered = 0;
    const covered: GenEntry[] = [];
    for (const e of broken) {
      const cands = Object.keys(input.teachers)
        .filter((id) => id !== scenario.staffId && !busy.has(`${id}|${e.day}|${e.periodSeq}`) && !unavailable.has(`${id}|${e.day}|${e.periodSeq}`) && (dayLoad.get(`${id}|${e.day}`) ?? 0) < input.teachers[id]!.maxPerDay)
        .map((id) => ({ id, k: [subjOf.get(id)?.has(e.subjectId!) ? 0 : 1, secOf.get(id)?.has(e.sectionId) ? 0 : 1, dayLoad.get(`${id}|${e.day}`) ?? 0] }))
        .sort((a, b) => a.k[0]! - b.k[0]! || a.k[1]! - b.k[1]! || a.k[2]! - b.k[2]! || a.id.localeCompare(b.id));
      const pick = cands[0]?.id;
      if (!pick) {
        uncovered++;
        continue;
      }
      busy.add(`${pick}|${e.day}|${e.periodSeq}`);
      dayLoad.set(`${pick}|${e.day}`, (dayLoad.get(`${pick}|${e.day}`) ?? 0) + 1);
      covered.push({ ...e, staffId: pick });
    }
    const fixedRows = current.filter((e) => e.fixedLabel);
    options.push(option('substitute_cover', input, [...fixedRows, ...cur.filter((e) => !bk.has(key(e))), ...covered], [], uncovered));
    // b) move the teacher's lessons to the days they are in (only possible for a partial week)
    const t = input.teachers[scenario.staffId];
    if (t) {
      const maxP = Math.max(1, ...input.sections.flatMap((s) => input.days.map((d) => (typeof s.periodsPerDay === 'number' ? s.periodsPerDay : s.periodsPerDay[d] ?? 0))));
      const off = [...days].flatMap((day) => Array.from({ length: maxP }, (_, i) => ({ day, periodSeq: i + 1 })));
      const inp = { ...input, teachers: { ...input.teachers, [scenario.staffId]: { ...t, unavailable: [...t.unavailable, ...off] } } };
      options.push(keepAndPlace('reshuffle', inp, broken));
    }
    // c) periods lost (library / supervision)
    options.push(option('drop_periods', input, current.filter((e) => !bk.has(key(e))), [], broken.length));
  } else if (scenario.kind === 'add_section') {
    const src = input.sections.find((s) => s.id === scenario.cloneOf);
    const inp: GenInput = src
      ? {
          ...input,
          sections: [...input.sections, { ...src, id: scenario.sectionId, classTeacherId: null, size: scenario.size ?? src.size ?? null }],
          allocations: [...input.allocations, ...input.allocations.filter((a) => a.sectionId === scenario.cloneOf && !a.unitKey && !a.combinedKey).map((a) => ({ ...a, id: `${a.id}~${scenario.sectionId}`, sectionId: scenario.sectionId }))],
        }
      : input;
    imp = impact([], inp);
    options.push(keepAndPlace('keep_and_place', inp, []));
    options.push(regenerate(inp));
  } else if (scenario.kind === 'bell_change') {
    const inp = withDayPattern(input, scenario.periodsPerDay);
    const sec = new Map(inp.sections.map((s) => [s.id, s]));
    const ppd = (s: string, d: number) => {
      const x = sec.get(s);
      return !x ? 0 : typeof x.periodsPerDay === 'number' ? x.periodsPerDay : x.periodsPerDay[d] ?? 0;
    };
    const broken = cur.filter((e) => !inp.days.includes(e.day) || e.periodSeq > ppd(e.sectionId, e.day));
    imp = impact(broken, inp);
    options.push(keepAndPlace('keep_and_place', inp, broken));
    options.push(regenerate(inp));
  } else {
    const room = (input.rooms ?? []).find((r) => r.id === scenario.roomId);
    const hit = (e: GenEntry) => e.roomId === scenario.roomId && (!scenario.day || e.day === scenario.day) && (!scenario.periodSeq || e.periodSeq === scenario.periodSeq);
    const broken = cur.filter(hit);
    const inp: GenInput = { ...input, roomUnavailable: [...(input.roomUnavailable ?? []), { roomId: scenario.roomId, day: scenario.day ?? null, periodSeq: scenario.periodSeq ?? null }] };
    imp = impact(broken, inp);
    // a) another free room of the same type in the same slot
    const used = new Set(cur.filter((e) => e.roomId).map((e) => `${e.roomId}|${e.day}|${e.periodSeq}`));
    const swapTo = new Map<string, string | null>();
    let uncovered = 0;
    for (const e of broken) {
      const slot = `${e.day}|${e.periodSeq}`;
      if (swapTo.has(slot)) continue;
      const alt = (input.rooms ?? []).filter((r) => r.id !== scenario.roomId && r.type === room?.type && (r.capacity == null || room?.capacity == null || r.capacity >= room.capacity * 0.8) && !used.has(`${r.id}|${slot}`))[0];
      swapTo.set(slot, alt?.id ?? null);
      if (alt) used.add(`${alt.id}|${slot}`);
    }
    const swapped = current
      .map((e) => (hit(e) && !e.fixedLabel ? { ...e, roomId: swapTo.get(`${e.day}|${e.periodSeq}`) ?? null, _lost: !swapTo.get(`${e.day}|${e.periodSeq}`) } : e))
      .filter((e) => {
        if ((e as { _lost?: boolean })._lost) {
          uncovered++;
          return false;
        }
        return true;
      })
      .map((e) => {
        const { _lost, ...rest } = e as GenEntry & { _lost?: boolean };
        void _lost;
        return rest;
      });
    options.push(option('swap_room', inp, swapped, [], uncovered));
    // b) move the affected lessons to slots where a room of that type is free
    options.push(keepAndPlace('move_lessons', inp, broken));
  }
  options = options.sort((a, b) => a.uncovered - b.uncovered || b.delta - a.delta || a.changes - b.changes);
  return { scenario, impact: imp, baseQuality, options };
}
