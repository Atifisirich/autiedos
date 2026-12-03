'use client';
/** What-if: simulate a change on the published timetable, see what breaks and the repair options; live data never changes. */
import { useState } from 'react';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { useLookups, opts, sectionLabel } from '@/lib/lookups';
import { Badge, Button, Card, ErrorBox, Field, Input, Select, Table, cx, useAction } from '@/components/ui';
import { localToday } from '@/lib/today';

const KINDS = ['teacher_leave', 'add_section', 'bell_change', 'room_unavailable'] as const;
const DAYS = [1, 2, 3, 4, 5, 6];

interface Named {
  day: number;
  period_seq: number;
  section: string;
  subject: string | null;
  teacher: string | null;
  room: string | null;
}
interface Result {
  id: string | null;
  draft_version_id: string | null;
  base_quality: number;
  impact: { broken: Named[]; broken_count: number; by_section: { section: string; n: number }[]; affected_staff: string[]; overloads: { teacher: string; demand: number; max: number }[]; overfull: { section: string; demand: number; capacity: number }[]; occurrences: number };
  options: { key: string; uncovered: number; unplaced: number; quality: number; delta: number; changes: number; components: { key: string; issuesBefore: number; issuesAfter: number; before: number; after: number }[]; diff: Record<string, number>; samples: { kind: string; from?: unknown; to?: unknown; at?: Named }[] }[];
}

export function WhatIfPanel({ versionId, dayPatterns, onOpenVersion }: { versionId?: string; dayPatterns: { key: string; name: string }[]; onOpenVersion: (id: string) => void }) {
  const { t, can } = useApp();
  const lk = useLookups();
  const saved = useApi<any[]>('/timetable/scenarios');
  const a = useAction();
  const [kind, setKind] = useState<(typeof KINDS)[number]>('teacher_leave');
  const [p, setP] = useState<Record<string, any>>({ from: localToday(), to: localToday() });
  const [res, setRes] = useState<Result | null>(null);
  const [name, setName] = useState('');
  const [ppd, setPpd] = useState<Record<string, string>>({});
  const params = () => {
    if (kind === 'teacher_leave') return { staff_id: p.staff_id, from: p.from, to: p.to };
    if (kind === 'add_section') return { clone_of: p.clone_of, size: p.size ? Number(p.size) : null };
    if (kind === 'bell_change') return p.pattern_key ? { pattern_key: p.pattern_key } : { periods_per_day: Object.fromEntries(Object.entries(ppd).filter(([, v]) => v !== '').map(([d, v]) => [d, Number(v)])) };
    return { room_id: p.room_id, day: p.day ? Number(p.day) : null, period_seq: p.period_seq ? Number(p.period_seq) : null };
  };
  const simulate = (extra: Record<string, unknown> = {}) => a.run(() => post<Result>('/timetable/what-if', { version_id: versionId || null, kind, params: params(), name: name || undefined, ...extra }));
  const label = (n: Named) => `${t(`day.${n.day}`)} · ${t('tto.period', { n: n.period_seq })} · ${n.section}${n.subject ? ` · ${n.subject}` : ''}${n.teacher ? ` · ${n.teacher}` : ''}`;
  return (
    <div className="space-y-4">
      <Card title={t('tto.whatif.title')}>
        <p className="mb-3 text-sm text-slate-600">{t('tto.whatif.hint')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('tto.whatif.kind')}>
            <Select value={kind} onChange={(e) => (setKind(e.target.value as typeof kind), setRes(null))} options={KINDS.map((k) => ({ value: k, label: t(`tto.whatif.kind.${k}`) }))} className="w-56" data-testid="whatif-kind" />
          </Field>
          {kind === 'teacher_leave' && (
            <>
              <Field label={t('common.person')}>
                <Select value={p.staff_id ?? ''} onChange={(e) => setP({ ...p, staff_id: e.target.value })} placeholder={t('common.choose')} options={opts(lk?.staff.filter((s) => s.is_teaching), (s) => s.full_name)} className="w-56" data-testid="whatif-staff" />
              </Field>
              <Field label={t('tto.whatif.from')}>
                <Input type="date" value={p.from} onChange={(e) => setP({ ...p, from: e.target.value })} />
              </Field>
              <Field label={t('tto.whatif.to')}>
                <Input type="date" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value })} />
              </Field>
            </>
          )}
          {kind === 'add_section' && (
            <>
              <Field label={t('tto.whatif.cloneOf')}>
                <Select value={p.clone_of ?? ''} onChange={(e) => setP({ ...p, clone_of: e.target.value })} placeholder={t('common.choose')} options={opts(lk?.sections, (s) => sectionLabel(lk, s))} className="w-56" />
              </Field>
              <Field label={t('tto.whatif.size')}>
                <Input type="number" min={1} value={p.size ?? ''} onChange={(e) => setP({ ...p, size: e.target.value })} className="w-24" />
              </Field>
            </>
          )}
          {kind === 'bell_change' && (
            <>
              {dayPatterns.length > 0 && (
                <Field label={t('tto.whatif.pattern')}>
                  <Select value={p.pattern_key ?? ''} onChange={(e) => setP({ ...p, pattern_key: e.target.value })} placeholder={t('tto.whatif.customPattern')} options={dayPatterns.map((d) => ({ value: d.key, label: d.name }))} className="w-48" />
                </Field>
              )}
              {!p.pattern_key &&
                DAYS.map((d) => (
                  <Field key={d} label={t(`day.${d}`)}>
                    <Input type="number" min={0} max={14} value={ppd[d] ?? ''} placeholder={t('tto.whatif.same')} onChange={(e) => setPpd({ ...ppd, [d]: e.target.value })} className="w-20" data-testid={`whatif-day-${d}`} />
                  </Field>
                ))}
            </>
          )}
          {kind === 'room_unavailable' && (
            <>
              <Field label={t('timetable.by.room')}>
                <Select value={p.room_id ?? ''} onChange={(e) => setP({ ...p, room_id: e.target.value })} placeholder={t('common.choose')} options={opts(lk?.rooms.filter((r) => r.room_type !== 'classroom'), (r) => r.name)} className="w-48" />
              </Field>
              <Field label={t('tto.whatif.day')}>
                <Select value={p.day ?? ''} onChange={(e) => setP({ ...p, day: e.target.value })} placeholder={t('tto.whatif.allWeek')} options={DAYS.map((d) => ({ value: String(d), label: t(`day.${d}`) }))} className="w-32" />
              </Field>
            </>
          )}
          <Button disabled={a.busy} onClick={async () => setRes((await simulate()) ?? null)} data-testid="whatif-run">
            {a.busy ? t('tto.whatif.running') : t('tto.whatif.run')}
          </Button>
        </div>
        <ErrorBox error={a.error} />
      </Card>

      {res && (
        <Card title={t('tto.whatif.impact')}>
          <div data-testid="whatif-result">
            <div className="mb-3 flex flex-wrap gap-2">
              <Badge tone={res.impact.broken_count ? 'red' : 'green'}>{t('tto.whatif.broken', { n: res.impact.broken_count })}</Badge>
              {kind === 'teacher_leave' && <Badge tone="gray">{t('tto.whatif.occurrences', { n: res.impact.occurrences })}</Badge>}
              {res.impact.overloads.map((o) => (
                <Badge key={o.teacher} tone="amber">
                  {t('tto.whatif.overload', { teacher: o.teacher, demand: o.demand, max: o.max })}
                </Badge>
              ))}
              {res.impact.overfull.map((o) => (
                <Badge key={o.section} tone="red">
                  {t('tto.whatif.overfull', { section: o.section, demand: o.demand, capacity: o.capacity })}
                </Badge>
              ))}
            </div>
            {res.impact.broken.length > 0 && (
              <details className="mb-3 text-sm">
                <summary className="cursor-pointer text-slate-700">{t('tto.whatif.brokenList')}</summary>
                <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">
                  {res.impact.broken.slice(0, 40).map((b, i) => (
                    <li key={i}>{label(b)}</li>
                  ))}
                </ul>
              </details>
            )}
            <p className="mb-2 text-sm font-semibold">{t('tto.whatif.options')}</p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {res.options.map((o, i) => (
                <div key={o.key} className={cx('rounded border p-3', i === 0 ? 'border-green-400 bg-green-50' : 'border-slate-200')} data-testid={`repair-${o.key}`}>
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t(`tto.repair.${o.key}`)}</span>
                    {i === 0 && <Badge tone="green">{t('tto.whatif.best')}</Badge>}
                  </div>
                  <p className="mb-2 text-xs text-slate-600">{t(`tto.repair.${o.key}.about`)}</p>
                  <div className="flex flex-wrap gap-1 text-xs">
                    <Badge tone={o.delta >= 0 ? 'green' : 'red'}>{t('tto.quality.delta', { delta: `${o.delta > 0 ? '+' : ''}${o.delta.toFixed(1)}` })}</Badge>
                    <Badge tone={o.uncovered ? 'red' : 'green'}>{t('tto.whatif.uncovered', { n: o.uncovered })}</Badge>
                    <Badge tone="gray">{t('tto.whatif.changes', { n: o.changes })}</Badge>
                  </div>
                  {o.components.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-[11px]">
                      {o.components.slice(0, 4).map((c) => (
                        <li key={c.key} className={c.after >= c.before ? 'text-green-800' : 'text-red-800'}>
                          {t('tto.quality.componentChange', { what: t(`ttq.${c.key}.title`), from: c.issuesBefore, to: c.issuesAfter })}
                        </li>
                      ))}
                    </ul>
                  )}
                  {can('timetable', 'create') && kind !== 'add_section' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="mt-2"
                      disabled={a.busy}
                      onClick={async () => {
                        const r = await simulate({ create_draft: o.key });
                        if (r?.draft_version_id) onOpenVersion(r.draft_version_id);
                      }}
                    >
                      {t('tto.whatif.makeDraft')}
                    </Button>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-2 border-t pt-3">
              <Field label={t('tto.whatif.name')}>
                <Input value={name} onChange={(e) => setName(e.target.value)} className="w-64" />
              </Field>
              <Button variant="secondary" disabled={a.busy} onClick={async () => (await simulate({ save: true })) && saved.reload()} data-testid="whatif-save">
                {t('tto.whatif.save')}
              </Button>
              <p className="text-xs text-slate-500">{t('tto.whatif.noLiveChange')}</p>
            </div>
          </div>
        </Card>
      )}

      <Card title={t('tto.whatif.saved')}>
        <Table
          rows={saved.data}
          empty={t('tto.whatif.noneSaved')}
          columns={[
            { key: 'name', header: t('common.name') },
            { key: 'kind', header: t('tto.whatif.kind'), render: (r) => t(`tto.whatif.kind.${r.kind}`) },
            { key: 'broken_count', header: t('tto.whatif.brokenCol') },
            { key: 'base_quality', header: t('tto.quality.title') },
            { key: 'created_at', header: t('common.date'), render: (r) => String(r.created_at).slice(0, 10) },
          ]}
        />
      </Card>
    </div>
  );
}
