/**
 * Difference between two timetables (version diff view, what-if impact): which lessons moved, changed teacher or room,
 * appeared or disappeared, counted per section and per teacher.
 */
import type { GenEntry } from './generator';

export interface DiffLesson {
  sectionId: string;
  subjectId: string | null;
  staffId: string | null;
  roomId: string | null;
  day: number;
  periodSeq: number;
}

export interface TimetableDiff {
  unchanged: number;
  moved: { from: DiffLesson; to: DiffLesson }[];
  teacherChanged: { at: DiffLesson; fromStaffId: string | null; toStaffId: string | null }[];
  roomChanged: { at: DiffLesson; fromRoomId: string | null; toRoomId: string | null }[];
  added: DiffLesson[];
  removed: DiffLesson[];
  /** changes per section / per teacher (both versions' teachers) */
  bySection: Record<string, number>;
  byStaff: Record<string, number>;
  total: number;
}

const L = (e: GenEntry): DiffLesson => ({ sectionId: e.sectionId, subjectId: e.subjectId, staffId: e.staffId, roomId: e.roomId, day: e.day, periodSeq: e.periodSeq });

export function diffTimetables(before: GenEntry[], after: GenEntry[]): TimetableDiff {
  const a = before.filter((e) => !e.fixedLabel && e.subjectId).map(L);
  const b = after.filter((e) => !e.fixedLabel && e.subjectId).map(L);
  const full = (x: DiffLesson) => `${x.sectionId}|${x.day}|${x.periodSeq}|${x.subjectId}|${x.staffId}|${x.roomId}`;
  const take = (list: DiffLesson[], key: (x: DiffLesson) => string) => {
    const m = new Map<string, DiffLesson[]>();
    for (const x of list) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
    return m;
  };
  // 1. identical
  let restA: DiffLesson[] = [];
  const bFull = take(b, full);
  let unchanged = 0;
  for (const x of a) {
    const l = bFull.get(full(x));
    if (l?.length) {
      l.pop();
      unchanged++;
    } else restA.push(x);
  }
  let restB = [...bFull.values()].flat();
  // 2. same slot and subject, other room / other teacher
  const roomChanged: TimetableDiff['roomChanged'] = [];
  const teacherChanged: TimetableDiff['teacherChanged'] = [];
  for (const [kind, key] of [
    ['room', (x: DiffLesson) => `${x.sectionId}|${x.day}|${x.periodSeq}|${x.subjectId}|${x.staffId}`],
    ['teacher', (x: DiffLesson) => `${x.sectionId}|${x.day}|${x.periodSeq}|${x.subjectId}`],
  ] as const) {
    const m = take(restB, key);
    const left: DiffLesson[] = [];
    for (const x of restA) {
      const l = m.get(key(x));
      const y = l?.pop();
      if (!y) {
        left.push(x);
        continue;
      }
      if (kind === 'room') roomChanged.push({ at: y, fromRoomId: x.roomId, toRoomId: y.roomId });
      else teacherChanged.push({ at: y, fromStaffId: x.staffId, toStaffId: y.staffId });
    }
    restA = left;
    restB = [...m.values()].flat();
  }
  // 3. same section, subject and teacher in another slot
  const moved: TimetableDiff['moved'] = [];
  const m = take(restB, (x) => `${x.sectionId}|${x.subjectId}|${x.staffId}`);
  const removed: DiffLesson[] = [];
  for (const x of restA.sort((p, q) => p.day - q.day || p.periodSeq - q.periodSeq)) {
    const l = m.get(`${x.sectionId}|${x.subjectId}|${x.staffId}`);
    const y = l?.shift();
    if (y) moved.push({ from: x, to: y });
    else removed.push(x);
  }
  const added = [...m.values()].flat();
  const bySection: Record<string, number> = {};
  const byStaff: Record<string, number> = {};
  const bump = (sec: string, ...staff: (string | null)[]) => {
    bySection[sec] = (bySection[sec] ?? 0) + 1;
    for (const s of new Set(staff)) if (s) byStaff[s] = (byStaff[s] ?? 0) + 1;
  };
  moved.forEach((x) => bump(x.to.sectionId, x.to.staffId));
  teacherChanged.forEach((x) => bump(x.at.sectionId, x.fromStaffId, x.toStaffId));
  roomChanged.forEach((x) => bump(x.at.sectionId, x.at.staffId));
  added.forEach((x) => bump(x.sectionId, x.staffId));
  removed.forEach((x) => bump(x.sectionId, x.staffId));
  return { unchanged, moved, teacherChanged, roomChanged, added, removed, bySection, byStaff, total: moved.length + teacherChanged.length + roomChanged.length + added.length + removed.length };
}
