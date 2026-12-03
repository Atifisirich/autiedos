'use client';
/**
 * Print-friendly class / teacher / room timetable (no PDF library: the browser prints this page), and the parent-friendly
 * class view (audience=parent: subjects and times only, no teacher names or rooms) with an "add to calendar" link.
 */
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useApp } from '@/lib/app';
import { get, useApi } from '@/lib/api';
import { useLookups, sectionLabel } from '@/lib/lookups';
import { Button } from '@/components/ui';

const DAYS = [1, 2, 3, 4, 5, 6];

function PrintView() {
  const { t, me } = useApp();
  const lk = useLookups();
  const sp = useSearchParams();
  const by = sp.get('by') ?? 'section';
  const id = sp.get('id') ?? '';
  const parent = sp.get('audience') === 'parent';
  const vq = sp.get('version_id') ? `&version_id=${sp.get('version_id')}` : '';
  const g = useApi<any>(id ? `/timetable/grid?by=${by}&id=${id}${vq}` : null);
  const [ics, setIcs] = useState<string | null>(null);
  useEffect(() => {
    if (!parent || !id) return;
    get<{ path: string }>(`/timetable/ics-link?by=parent&id=${id}`)
      .then((r) => setIcs(r.path))
      .catch(() => setIcs(null));
  }, [parent, id]);
  const title =
    by === 'section' ? sectionLabel(lk, lk?.sections.find((s) => s.id === id) ?? { name: '', programme_id: '' }) : by === 'teacher' ? lk?.staff.find((s) => s.id === id)?.full_name ?? '' : lk?.rooms.find((r) => r.id === id)?.name ?? '';
  const cell = (d: number, p: number) => (g.data?.entries ?? []).filter((e: any) => e.day === d && e.period_seq === p);
  return (
    <div className="mx-auto max-w-5xl bg-white p-4 print:p-0" data-testid="print-view">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm text-slate-500">{me?.org.name}</p>
          <h1 className="text-xl font-semibold">{parent ? t('tto.print.parentTitle', { name: title }) : t('tto.print.title', { name: title, view: t(`timetable.by.${by}`) })}</h1>
          {g.data?.version && <p className="text-xs text-slate-500">{t('tto.print.version', { name: g.data.version.name, from: g.data.version.effective_from ?? '—' })}</p>}
        </div>
        <div className="no-print flex gap-2">
          {ics && (
            <a href={ics} className="inline-flex min-h-[32px] items-center rounded border border-slate-300 px-3 text-sm" data-testid="parent-ics">
              {t('tto.print.addCalendar')}
            </a>
          )}
          <Button size="sm" onClick={() => window.print()}>
            {t('tto.print.print')}
          </Button>
        </div>
      </div>
      {parent && <p className="mb-3 text-sm text-slate-600">{t('tto.print.parentHint')}</p>}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs print:text-[10px]">
          <thead>
            <tr>
              <th className="border border-slate-400 p-1 text-left">{t('timetable.period')}</th>
              {DAYS.map((d) => (
                <th key={d} className="border border-slate-400 p-1">
                  {t(`day.${d}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(g.data?.periods ?? []).map((p: any) => (
              <tr key={p.teaching_index} className="break-inside-avoid">
                <td className="whitespace-nowrap border border-slate-400 p-1">
                  <span className="font-medium">{p.label}</span>
                  <div className="text-[10px] text-slate-600">
                    {p.starts_at?.slice(0, 5)}–{p.ends_at?.slice(0, 5)}
                  </div>
                </td>
                {DAYS.map((d) => (
                  <td key={d} className="border border-slate-400 p-1 align-top">
                    {cell(d, p.teaching_index).map((e: any) => (
                      <div key={e.id}>
                        <span className="font-medium">{e.fixed_label ?? e.subject_name}</span>
                        {!parent && <span className="block text-slate-600">{by === 'section' ? e.staff_name : e.section_name}</span>}
                        {!parent && e.room_name && <span className="block text-slate-500">{e.room_name}</span>}
                      </div>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[10px] text-slate-400">{t('tto.print.footer', { date: new Date().toISOString().slice(0, 10) })}</p>
    </div>
  );
}

export default function TimetablePrint() {
  return (
    <Suspense fallback={null}>
      <PrintView />
    </Suspense>
  );
}
