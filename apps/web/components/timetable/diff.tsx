'use client';
/** Compare any two timetable versions: lessons moved, other teacher, other room, added, removed. */
import { useState } from 'react';
import { useApp } from '@/lib/app';
import { useApi } from '@/lib/api';
import { Badge, Card, Field, Select, Stat } from '@/components/ui';

interface L {
  sectionId: string;
  subjectId: string | null;
  staffId: string | null;
  roomId: string | null;
  day: number;
  periodSeq: number;
}

export function DiffPanel({ versions }: { versions: { id: string; name: string; status: string }[] }) {
  const { t } = useApp();
  const [a, setA] = useState(versions.find((v) => v.status === 'published')?.id ?? versions[1]?.id ?? '');
  const [b, setB] = useState(versions.find((v) => v.id !== a)?.id ?? '');
  const d = useApi<any>(a && b && a !== b ? `/timetable/diff?a=${a}&b=${b}` : null);
  const nm = d.data?.names ?? { sections: {}, subjects: {}, staff: {}, rooms: {} };
  const at = (x: L) => `${t(`day.${x.day}`)} ${t('tto.period', { n: x.periodSeq })}`;
  const what = (x: L) => `${nm.sections[x.sectionId] ?? ''} · ${x.subjectId ? nm.subjects[x.subjectId] ?? '' : ''}`;
  const opt = versions.map((v) => ({ value: v.id, label: `${v.name} (${t(`status.${v.status}`)})` }));
  return (
    <div className="space-y-4">
      <Card title={t('tto.diff.title')}>
        <div className="flex flex-wrap gap-2">
          <Field label={t('tto.diff.before')}>
            <Select value={a} onChange={(e) => setA(e.target.value)} options={opt} className="w-72" data-testid="diff-a" />
          </Field>
          <Field label={t('tto.diff.after')}>
            <Select value={b} onChange={(e) => setB(e.target.value)} options={opt} className="w-72" data-testid="diff-b" />
          </Field>
        </div>
        {a === b && <p className="text-sm text-slate-500">{t('tto.diff.pickTwo')}</p>}
      </Card>
      {d.data && (
        <div data-testid="diff-result" className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
            <Stat label={t('tto.diff.unchanged')} value={d.data.unchanged} />
            <Stat label={t('tto.diff.moved')} value={d.data.moved.length} tone={d.data.moved.length ? 'amber' : undefined} />
            <Stat label={t('tto.diff.teacher')} value={d.data.teacherChanged.length} />
            <Stat label={t('tto.diff.room')} value={d.data.roomChanged.length} />
            <Stat label={t('tto.diff.added')} value={d.data.added.length} />
            <Stat label={t('tto.diff.removed')} value={d.data.removed.length} tone={d.data.removed.length ? 'red' : undefined} />
          </div>
          <p className="text-sm text-slate-700">{t('tto.diff.summary', { n: d.data.total, sections: Object.keys(d.data.bySection).length, teachers: Object.keys(d.data.byStaff).length })}</p>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title={t('tto.diff.moved')}>
              <ul className="space-y-1 text-xs">
                {d.data.moved.slice(0, 60).map((m: { from: L; to: L }, i: number) => (
                  <li key={i}>
                    <span className="font-medium">{what(m.to)}</span> {t('tto.diff.fromTo', { from: at(m.from), to: at(m.to) })}
                  </li>
                ))}
              </ul>
            </Card>
            <Card title={t('tto.diff.otherChanges')}>
              <ul className="space-y-1 text-xs">
                {d.data.teacherChanged.slice(0, 40).map((m: { at: L; fromStaffId: string; toStaffId: string }, i: number) => (
                  <li key={`t${i}`}>
                    <Badge tone="blue">{t('tto.diff.teacher')}</Badge> {what(m.at)} · {at(m.at)} · {t('tto.diff.fromTo', { from: nm.staff[m.fromStaffId] ?? '—', to: nm.staff[m.toStaffId] ?? '—' })}
                  </li>
                ))}
                {d.data.roomChanged.slice(0, 40).map((m: { at: L; fromRoomId: string; toRoomId: string }, i: number) => (
                  <li key={`r${i}`}>
                    <Badge tone="purple">{t('tto.diff.room')}</Badge> {what(m.at)} · {at(m.at)} · {t('tto.diff.fromTo', { from: nm.rooms[m.fromRoomId] ?? '—', to: nm.rooms[m.toRoomId] ?? '—' })}
                  </li>
                ))}
                {d.data.added.slice(0, 40).map((m: L, i: number) => (
                  <li key={`a${i}`}>
                    <Badge tone="green">{t('tto.diff.added')}</Badge> {what(m)} · {at(m)}
                  </li>
                ))}
                {d.data.removed.slice(0, 40).map((m: L, i: number) => (
                  <li key={`x${i}`}>
                    <Badge tone="red">{t('tto.diff.removed')}</Badge> {what(m)} · {at(m)}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
