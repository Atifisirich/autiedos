/**
 * Workload analytics (docs/timetable-specialty.md): teacher load heat map per day and period, fairness index, free-period
 * clusters, room utilisation. Pure: the server feeds it published entries, the tests feed it generated ones.
 */
import type { GenEntry } from './generator';

export interface TeacherLoad {
  staffId: string;
  week: number;
  maxPerWeek: number | null;
  /** load / max per week (null when no max) */
  ratio: number | null;
  byDay: Record<number, number>;
  /** day x period: 1 when teaching */
  grid: number[][];
  longestRun: number;
  /** idle periods between first and last lesson, all week */
  gaps: number;
  /** lengths of the free blocks inside the school day (e.g. [2, 1, 3]); longer blocks are more usable */
  freeBlocks: number[];
}

export interface RoomUse {
  roomId: string;
  used: number;
  available: number;
  utilisation: number;
}

export interface WorkloadReport {
  days: number[];
  periods: number;
  /** teachers teaching in each day x period (school heat map) */
  heat: number[][];
  teachers: TeacherLoad[];
  /** Jain's fairness index over load ratio (1 = everyone equally loaded against their own maximum) */
  fairnessIndex: number;
  rooms: RoomUse[];
  /** share of free teacher time that comes in blocks of 2+ periods (planning time) */
  freeClustering: number;
}

export function workloadAnalytics(
  entries: GenEntry[],
  opts: { days: number[]; periods: number; teachers?: Record<string, { maxPerWeek?: number | null }>; rooms?: { id: string }[] },
): WorkloadReport {
  const { days, periods } = opts;
  const di = new Map(days.map((d, i) => [d, i]));
  const heat = days.map(() => Array.from({ length: periods }, () => 0));
  const slots = new Map<string, Set<string>>();
  const roomSlots = new Map<string, Set<string>>();
  for (const e of entries) {
    if (e.fixedLabel || di.get(e.day) === undefined || e.periodSeq < 1 || e.periodSeq > periods) continue;
    if (e.staffId) slots.set(e.staffId, (slots.get(e.staffId) ?? new Set()).add(`${e.day}:${e.periodSeq}`));
    if (e.roomId) roomSlots.set(e.roomId, (roomSlots.get(e.roomId) ?? new Set()).add(`${e.day}:${e.periodSeq}`));
  }
  const ids = new Set([...slots.keys(), ...Object.keys(opts.teachers ?? {})]);
  const teachers: TeacherLoad[] = [];
  let freeTotal = 0;
  let freeClustered = 0;
  for (const staffId of [...ids].sort()) {
    const set = slots.get(staffId) ?? new Set<string>();
    const grid = days.map(() => Array.from({ length: periods }, () => 0));
    for (const k of set) {
      const [d, p] = k.split(':').map(Number);
      grid[di.get(d!)!]![p! - 1] = 1;
      heat[di.get(d!)!]![p! - 1]! += 1;
    }
    const byDay: Record<number, number> = {};
    let longestRun = 0;
    let gaps = 0;
    const freeBlocks: number[] = [];
    days.forEach((d, i) => {
      const row = grid[i]!;
      byDay[d] = row.reduce((a, b) => a + b, 0);
      let run = 0;
      let free = 0;
      const first = row.indexOf(1);
      const last = row.lastIndexOf(1);
      row.forEach((v, p) => {
        if (v) {
          run++;
          longestRun = Math.max(longestRun, run);
          if (free) freeBlocks.push(free);
          free = 0;
        } else {
          run = 0;
          free++;
          if (first >= 0 && p > first && p < last) gaps++;
        }
      });
      if (free) freeBlocks.push(free);
    });
    for (const f of freeBlocks) {
      freeTotal += f;
      if (f >= 2) freeClustered += f;
    }
    const max = opts.teachers?.[staffId]?.maxPerWeek ?? null;
    teachers.push({ staffId, week: set.size, maxPerWeek: max, ratio: max ? set.size / max : null, byDay, grid, longestRun, gaps, freeBlocks });
  }
  const ratios = teachers.filter((t) => t.week > 0).map((t) => t.ratio ?? t.week);
  const sum = ratios.reduce((a, b) => a + b, 0);
  const sq = ratios.reduce((a, b) => a + b * b, 0);
  const fairnessIndex = ratios.length && sq ? Math.round(((sum * sum) / (ratios.length * sq)) * 1000) / 1000 : 1;
  const available = days.length * periods;
  const roomIds = new Set([...roomSlots.keys(), ...(opts.rooms ?? []).map((r) => r.id)]);
  const rooms = [...roomIds].sort().map((roomId) => {
    const used = roomSlots.get(roomId)?.size ?? 0;
    return { roomId, used, available, utilisation: available ? Math.round((used / available) * 1000) / 10 : 0 };
  });
  return { days, periods, heat, teachers, fairnessIndex, rooms, freeClustering: freeTotal ? Math.round((freeClustered / freeTotal) * 1000) / 10 : 100 };
}
