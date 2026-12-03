'use client';
/** Workload analytics: school heat map, per-teacher load rows, fairness index, free-period clusters, room utilisation. */
import { useApp } from '@/lib/app';
import { useApi } from '@/lib/api';
import { Card, Stat, Table, cx } from '@/components/ui';

const heatCls = (v: number, max: number) => {
  const r = max ? v / max : 0;
  return r === 0 ? 'bg-slate-50 text-slate-400' : r < 0.25 ? 'bg-brand-50' : r < 0.5 ? 'bg-brand-100' : r < 0.75 ? 'bg-brand-500 text-white' : 'bg-brand-700 text-white';
};

export function AnalyticsPanel({ versionId }: { versionId?: string }) {
  const { t } = useApp();
  const w = useApi<any>(`/timetable/analytics${versionId ? `?version_id=${versionId}` : ''}`);
  if (!w.data) return w.data === null && !w.loading ? <p className="text-sm text-slate-500">{t('timetable.noVersion')}</p> : null;
  const d = w.data;
  const max = Math.max(1, ...d.heat.flat());
  const periods: number[] = Array.from({ length: d.periods }, (_, i) => i + 1);
  return (
    <div className="space-y-4" data-testid="analytics">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t('tto.analytics.fairness')} value={d.fairnessIndex.toFixed(2)} tone={d.fairnessIndex >= 0.9 ? 'green' : d.fairnessIndex >= 0.75 ? 'amber' : 'red'} />
        <Stat label={t('tto.analytics.freeClustered')} value={`${d.freeClustering}%`} />
        <Stat label={t('tto.analytics.teachers')} value={d.teachers.filter((x: any) => x.week > 0).length} />
        <Stat label={t('tto.analytics.busiestRoom')} value={d.rooms[0] ? `${d.rooms[0].utilisation}%` : '—'} />
      </div>
      <Card title={t('tto.analytics.heat')}>
        <p className="mb-2 text-xs text-slate-500">{t('tto.analytics.heatHint')}</p>
        <div className="overflow-x-auto">
          <table className="border-collapse text-xs" data-testid="heatmap">
            <thead>
              <tr>
                <th className="p-1" />
                {periods.map((p) => (
                  <th key={p} className="p-1 font-normal text-slate-500">
                    {p}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.days.map((day: number, i: number) => (
                <tr key={day}>
                  <th className="p-1 pr-2 text-left font-normal">{t(`day.${day}`)}</th>
                  {d.heat[i].map((v: number, j: number) => (
                    <td key={j} className={cx('h-8 w-9 border border-white text-center tabular-nums', heatCls(v, max))} title={t('tto.analytics.cell', { n: v })}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={t('tto.analytics.perTeacher')}>
        <Table
          rows={d.teachers.filter((x: any) => x.week > 0)}
          rowKey={(r) => r.staffId}
          columns={[
            { key: 'name', header: t('common.person') },
            { key: 'week', header: t('timetable.periodsWeek'), render: (r) => <span className={r.maxPerWeek && r.week > r.maxPerWeek ? 'font-semibold text-red-700' : ''}>{r.maxPerWeek ? `${r.week} / ${r.maxPerWeek}` : r.week}</span> },
            { key: 'longestRun', header: t('tto.analytics.longestRun') },
            { key: 'gaps', header: t('tto.analytics.gaps') },
            { key: 'freeBlocks', header: t('tto.analytics.freeBlocks'), render: (r) => (r.freeBlocks as number[]).filter((x) => x >= 2).length },
            {
              key: 'grid',
              header: t('tto.analytics.week'),
              render: (r) => (
                <div className="flex flex-col gap-px" aria-hidden>
                  {(r.grid as number[][]).map((row, i) => (
                    <div key={i} className="flex gap-px">
                      {row.map((v, j) => (
                        <span key={j} className={cx('inline-block h-1.5 w-2', v ? 'bg-brand-500' : 'bg-slate-200')} />
                      ))}
                    </div>
                  ))}
                </div>
              ),
            },
          ]}
        />
      </Card>
      <Card title={t('tto.analytics.rooms')}>
        <ul className="space-y-1 text-xs">
          {d.rooms.map((r: any) => (
            <li key={r.roomId} className="flex items-center gap-2">
              <span className="w-40 truncate">{r.name}</span>
              <span className="h-2 flex-1 rounded bg-slate-100">
                <span className="block h-2 rounded bg-brand-500" style={{ width: `${Math.max(1, r.utilisation)}%` }} />
              </span>
              <span className="w-24 text-right tabular-nums">{t('tto.analytics.used', { used: r.used, available: r.available })}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
