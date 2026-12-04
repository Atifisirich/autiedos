'use client';
/**
 * Timetable: view by section / teacher / room, three scored options, drag-and-drop with live clash check and quality
 * change, locked cells kept by regeneration, what-if scenarios, version diff, workload analytics, rules, exports
 * (docs/timetable-specialty.md). Phone width: a day-by-day list instead of the week grid.
 */
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/lib/app';
import { download, get, post, useApi } from '@/lib/api';
import { useLookups, opts, sectionLabel } from '@/lib/lookups';
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, StatusBadge, Table, Tabs, cx, useAction } from '@/components/ui';
import { localToday } from '@/lib/today';
import { DeltaChips, QualityBars, QualityScore } from '@/components/timetable/quality';
import { OptionsPanel } from '@/components/timetable/options';
import { WhatIfPanel } from '@/components/timetable/whatif';
import { DiffPanel } from '@/components/timetable/diff';
import { AnalyticsPanel } from '@/components/timetable/analytics';
import { SettingsPanel } from '@/components/timetable/settings';

const DAYS = [1, 2, 3, 4, 5, 6];

interface Preview {
  clashes: { type: string }[];
  fixed_slot: boolean;
  locked: boolean;
  before: number;
  after: number;
  delta: { total: number; components: { key: string; before: number; after: number; issuesBefore: number; issuesAfter: number }[] };
}

export default function Timetable() {
  const { t, can, me } = useApp();
  const lk = useLookups();
  const desk = can('timetable', 'edit');
  const [tab, setTab] = useState('grid');
  const versions = useApi<any[]>('/timetable/versions');
  const [version, setVersion] = useState('');
  const teacherView = !!me?.staff.is_teaching && !desk;
  const [by, setBy] = useState(teacherView ? 'teacher' : 'section');
  const [id, setId] = useState('');
  useEffect(() => {
    if (id || !lk) return;
    if (by === 'teacher' && teacherView && me) setId(me.staff.id);
    else setId(by === 'section' ? lk.sections[0]?.id ?? '' : by === 'teacher' ? lk.staff.find((s) => s.is_teaching)?.id ?? '' : lk.rooms[0]?.id ?? '');
  }, [lk, by, id, teacherView, me]);
  const grid = useApi<any>(id ? `/timetable/grid?by=${by}&id=${id}${version ? `&version_id=${version}` : ''}` : null);
  const v = grid.data?.version;
  const quality = useApi<any>(v?.id && tab === 'grid' ? `/timetable/versions/${v.id}/quality` : null);
  const workload = useApi<any[]>(tab === 'workload' ? `/timetable/workload${version ? `?version_id=${version}` : ''}` : null);
  const settings = useApi<any>(desk && (tab === 'whatif' || tab === 'grid') ? '/timetable/settings' : null);
  const [freeQ, setFreeQ] = useState({ date: localToday(), period_seq: '1' });
  const free = useApi<any[]>(tab === 'free' ? `/timetable/free-teachers?date=${freeQ.date}&period_seq=${freeQ.period_seq}` : null);
  const a = useAction();
  const [genName, setGenName] = useState('');
  const [publishOpen, setPublishOpen] = useState(false);
  const [effective, setEffective] = useState(localToday());
  const [drag, setDrag] = useState<string | null>(null);
  const [, setOver] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const previews = useRef(new Map<string, Preview>());
  const [clashes, setClashes] = useState<{ list: any[]; day: number; seq: number; entry: string; delta?: Preview['delta'] } | null>(null);
  const [lastMove, setLastMove] = useState<Preview['delta'] | null>(null);
  const [showQuality, setShowQuality] = useState(false);
  const [icsPath, setIcsPath] = useState<string | null>(null);
  const editable = can('timetable', 'edit') && v && (v.status === 'draft' || v.status === 'generated');
  const cell = (day: number, seq: number) => (grid.data?.entries ?? []).filter((e: any) => e.day === day && e.period_seq === seq);

  // Live clash check AND quality change while dragging over a cell (cached per entry and cell).
  const overRef = useRef<string | null>(null);
  const onOver = async (day: number, seq: number) => {
    if (!drag || !v) return;
    const k = `${drag}|${day}|${seq}`;
    if (overRef.current === k) return;
    overRef.current = k;
    setOver(k);
    const hit = previews.current.get(k);
    if (hit) return setPreview(hit);
    setPreview(null);
    try {
      const p = await get<Preview>(`/timetable/versions/${v.id}/preview-move?entry_id=${drag}&day=${day}&period_seq=${seq}`);
      previews.current.set(k, p);
      if (overRef.current === k) setPreview(p);
    } catch {
      /* the drop re-checks on the server */
    }
  };
  const drop = async (day: number, seq: number) => {
    if (!drag || !v) return;
    const entry = drag;
    const p = previews.current.get(`${entry}|${day}|${seq}`);
    setDrag(null);
    setOver(null);
    overRef.current = null;
    setPreview(null);
    const check = await a.run(() => post<{ applied: boolean; clashes: any[] }>(`/timetable/versions/${v.id}/edit`, { op: 'move', entry_id: entry, day, period_seq: seq }));
    if (check && !check.applied) setClashes({ list: check.clashes, day, seq, entry, delta: p?.delta });
    else if (check) setLastMove(p?.delta ?? null);
    previews.current.clear();
    await grid.reload();
    await quality.reload();
  };
  const choices = by === 'section' ? opts(lk?.sections, (s) => sectionLabel(lk, s)) : by === 'teacher' ? opts(lk?.staff.filter((s) => s.is_teaching), (s) => s.full_name) : opts(lk?.rooms, (r) => r.name);
  const openVersion = (vid: string) => {
    setVersion(vid);
    setTab('grid');
    versions.reload();
  };
  const exportQs = `by=${by}&id=${id}${v ? `&version_id=${v.id}` : ''}`;
  const tabs = [
    { value: 'grid', label: t('timetable.grid') },
    ...(desk ? [{ value: 'options', label: t('tto.tab.options') }, { value: 'whatif', label: t('tto.tab.whatif') }, { value: 'compare', label: t('tto.tab.compare') }] : []),
    { value: 'versions', label: t('timetable.versions') },
    { value: 'workload', label: t('timetable.workload') },
    { value: 'free', label: t('timetable.freeTeachers') },
    ...(desk ? [{ value: 'rules', label: t('tto.tab.rules') }] : []),
  ];
  return (
    <div>
      <PageHeader
        title={t('nav.timetable')}
        actions={
          v && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => download(`/timetable/export?${exportQs}`)}>
                {t('common.exportExcel')}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => download(`/timetable/export.csv?${exportQs}`)} data-testid="export-csv">
                {t('tto.export.csv')}
              </Button>
              <Link href={`/os/timetable/print?${exportQs}`} className="inline-flex min-h-[32px] items-center rounded border border-slate-300 px-3 text-sm" data-testid="print-link">
                {t('tto.export.print')}
              </Link>
              {by === 'section' && (
                <Link href={`/os/timetable/print?${exportQs}&audience=parent`} className="inline-flex min-h-[32px] items-center rounded border border-slate-300 px-3 text-sm">
                  {t('tto.export.parent')}
                </Link>
              )}
              {by !== 'room' && (
                <Button variant="secondary" size="sm" onClick={async () => setIcsPath((await a.run(() => get<{ path: string }>(`/timetable/ics-link?by=${by}&id=${id}`)))?.path ?? null)}>
                  {t('tto.export.ics')}
                </Button>
              )}
            </div>
          )
        }
      />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'grid' && (
        <Card>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Select aria-label={t('timetable.version')} value={version} onChange={(e) => setVersion(e.target.value)} placeholder={t('timetable.current')} options={(versions.data ?? []).map((x) => ({ value: x.id, label: `${x.name} (${t(`status.${x.status}`)})` }))} className="w-full sm:w-60" />
            <Select aria-label={t('timetable.viewBy')} value={by} onChange={(e) => (setBy(e.target.value), setId(''))} options={['section', 'teacher', 'room'].map((x) => ({ value: x, label: t(`timetable.by.${x}`) }))} className="w-40" />
            <Select aria-label={t('common.choose')} value={id} onChange={(e) => setId(e.target.value)} options={choices} className="w-full sm:w-56" />
            {v && <StatusBadge status={v.status} />}
            {Array.isArray(v?.unplaced) && v.unplaced.length > 0 && <Badge tone="amber">{t('timetable.unplaced', { n: v.unplaced.reduce((n: number, u: any) => n + (u.periods ?? 0), 0) })}</Badge>}
            {quality.data && (
              <button type="button" onClick={() => setShowQuality(!showQuality)} className="inline-flex items-center gap-1" aria-expanded={showQuality}>
                <QualityScore value={quality.data.total} />
                <span className="text-xs text-brand-700 underline">{showQuality ? t('tto.quality.hide') : t('tto.quality.why')}</span>
              </button>
            )}
          </div>
          {showQuality && quality.data && (
            <div className="mb-3 rounded border border-slate-200 p-3" data-testid="quality-panel">
              <QualityBars report={quality.data} />
            </div>
          )}
          {editable && <p className="mb-2 text-xs text-slate-500">{t('tto.grid.dragHint')}</p>}
          {drag && (
            <div className="sticky top-14 z-10 mb-2 flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-white p-2 text-xs shadow" role="status" data-testid="drag-preview">
              {!preview && <span className="text-slate-500">{t('tto.grid.checking')}</span>}
              {preview && (preview.clashes.length || preview.fixed_slot ? <Badge tone="red">{t('tto.grid.clashCount', { n: preview.clashes.length + (preview.fixed_slot ? 1 : 0) })}</Badge> : <Badge tone="green">{t('tto.grid.noClash')}</Badge>)}
              {preview && <DeltaChips delta={preview.delta} />}
            </div>
          )}
          {lastMove && !drag && (
            <div className="mb-2 flex items-center gap-2 text-xs" data-testid="last-move">
              <span>{t('tto.grid.moved')}</span>
              <DeltaChips delta={lastMove} />
            </div>
          )}
          {/* phone: day by day */}
          <div className="space-y-3 md:hidden" data-testid="day-list">
            {DAYS.map((d) => {
              const items = (grid.data?.periods ?? []).map((p: any) => ({ p, es: cell(d, p.teaching_index) })).filter((x: any) => x.es.length);
              if (!items.length) return null;
              return (
                <div key={d}>
                  <h3 className="mb-1 text-sm font-semibold">{t(`day.${d}`)}</h3>
                  <ul className="divide-y rounded border">
                    {items.map(({ p, es }: any) => (
                      <li key={p.teaching_index} className="flex gap-3 p-2 text-sm">
                        <span className="w-14 shrink-0 text-xs text-slate-500">
                          {p.label}
                          <br />
                          {p.starts_at?.slice(0, 5)}
                        </span>
                        <span className="min-w-0">
                          {es.map((e: any) => (
                            <span key={e.id} className="block">
                              <span className="font-medium">{e.fixed_label ?? e.subject_name}</span>
                              <span className="text-slate-600">{` · ${by === 'section' ? e.staff_name ?? '' : e.section_name}${e.room_name ? ` · ${e.room_name}` : ''}`}</span>
                            </span>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full border-collapse text-xs" data-testid="tt-grid">
              <thead>
                <tr>
                  <th className="border border-slate-200 p-1">{t('timetable.period')}</th>
                  {DAYS.map((d) => (
                    <th key={d} className="border border-slate-200 p-1">
                      {t(`day.${d}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(grid.data?.periods ?? []).map((p: any) => (
                  <tr key={p.teaching_index}>
                    <td className="whitespace-nowrap border border-slate-200 p-1">
                      {p.label}
                      <div className="text-[10px] text-slate-500">
                        {p.starts_at?.slice(0, 5)}–{p.ends_at?.slice(0, 5)}
                      </div>
                    </td>
                    {DAYS.map((d) => {
                      const k = drag ? `${drag}|${d}|${p.teaching_index}` : '';
                      const pv = k ? previews.current.get(k) : undefined;
                      return (
                        <td
                          key={d}
                          data-cell={`${d}-${p.teaching_index}`}
                          onDragOver={(e) => {
                            if (!editable) return;
                            e.preventDefault();
                            void onOver(d, p.teaching_index);
                          }}
                          onDrop={() => drop(d, p.teaching_index)}
                          className={cx('min-w-[110px] border border-slate-200 p-1 align-top', drag && 'bg-brand-50', pv && (pv.clashes.length || pv.fixed_slot ? 'bg-red-50' : pv.delta.total >= 0 ? 'bg-green-50' : 'bg-amber-50'))}
                        >
                          {cell(d, p.teaching_index).map((e: any) => (
                            <div
                              key={e.id}
                              data-entry={e.id}
                              draggable={!!editable && !e.locked && !e.fixed_label}
                              onDragStart={() => (setDrag(e.id), setLastMove(null))}
                              onDragEnd={() => (setDrag(null), setOver(null), (overRef.current = null), setPreview(null))}
                              className={cx('mb-1 rounded bg-slate-100 p-1', e.locked && 'ring-1 ring-amber-400', editable && !e.locked && 'cursor-move')}
                            >
                              <div className="font-medium">
                                {e.locked && !e.fixed_label && <span aria-label={t('tto.grid.pinned')}>{'📌 '}</span>}
                                {e.fixed_label ?? e.subject_name}
                              </div>
                              <div className="text-slate-600">
                                {by === 'section' ? e.staff_name : e.section_name}
                                {e.room_name && ` · ${e.room_name}`}
                              </div>
                              {editable && !e.fixed_label && (
                                <button className="text-[10px] text-brand-700" onClick={async () => (await a.run(() => post(`/timetable/versions/${v.id}/edit`, { op: e.locked ? 'unlock' : 'lock', entry_id: e.id }))) && grid.reload()} data-testid="pin-toggle">
                                  {e.locked ? t('tto.grid.unpin') : t('tto.grid.pin')}
                                </button>
                              )}
                            </div>
                          ))}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!grid.data?.version && grid.data && <p className="text-sm text-slate-500">{t('timetable.noVersion')}</p>}
          <ErrorBox error={a.error} />
        </Card>
      )}
      {tab === 'options' && <OptionsPanel versions={(versions.data ?? []).filter((x) => x.status !== 'generating')} onOpen={openVersion} />}
      {tab === 'whatif' && <WhatIfPanel versionId={version || undefined} dayPatterns={settings.data?.day_patterns ?? []} onOpenVersion={openVersion} />}
      {tab === 'compare' && versions.data && <DiffPanel versions={versions.data.filter((x) => x.status !== 'generating')} />}
      {tab === 'rules' && <SettingsPanel />}
      {tab === 'versions' && (
        <Card>
          {can('timetable', 'create') && (
            <div className="mb-4 flex flex-wrap items-end gap-2">
              <Field label={t('timetable.newName')}>
                <Input value={genName} onChange={(e) => setGenName(e.target.value)} />
              </Field>
              <Button disabled={!genName || a.busy} onClick={async () => (await a.run(() => post('/timetable/generate', { name: genName, keep_locked_from_version_id: version || null }))) && (setGenName(''), setTimeout(() => versions.reload(), 1500))}>
                {t('timetable.generate')}
              </Button>
              <p className="text-xs text-slate-500">{t('timetable.generateHint')}</p>
            </div>
          )}
          <Table
            rows={versions.data}
            columns={[
              { key: 'name', header: t('common.name') },
              { key: 'status', header: t('common.status'), render: (r) => <StatusBadge status={r.status} /> },
              { key: 'unplaced', header: t('timetable.unplacedCol'), render: (r) => (Array.isArray(r.unplaced) ? r.unplaced.reduce((n: number, u: any) => n + (u.periods ?? 0), 0) : '—') },
              { key: 'effective_from', header: t('timetable.effectiveFrom') },
              {
                key: 'actions',
                header: '',
                render: (r) => (
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => (setVersion(r.id), setTab('grid'))}>
                      {t('common.open')}
                    </Button>
                    {can('timetable', 'edit') && r.status !== 'draft' && r.status !== 'generating' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          const x = await a.run(() => post<{ version_id: string }>(`/timetable/versions/${r.id}/revision`, { name: `${r.name} (${t('timetable.revision')})` }));
                          if (x) {
                            versions.reload();
                            setVersion(x.version_id);
                          }
                        }}
                      >
                        {t('timetable.revise')}
                      </Button>
                    )}
                    {can('timetable', 'approve') && (r.status === 'draft' || r.status === 'generated') && (
                      <Button size="sm" onClick={() => (setVersion(r.id), setPublishOpen(true))} data-testid="publish-open">
                        {t('timetable.publish')}
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
          <ErrorBox error={a.error} />
        </Card>
      )}
      {tab === 'workload' && (
        <div className="space-y-4">
          <AnalyticsPanel versionId={version || undefined} />
          <Card title={t('timetable.workload')}>
            <Table rows={workload.data} columns={[{ key: 'full_name', header: t('common.person') }, { key: 'periods_week', header: t('timetable.periodsWeek'), render: (r) => <span className={r.periods_week > r.max_periods_week ? 'font-semibold text-red-700' : ''}>{r.periods_week} / {r.max_periods_week}</span> }, { key: 'max_day', header: t('timetable.maxDay') }, ...DAYS.map((d) => ({ key: `d${d}`, header: t(`day.${d}`), render: (r: any) => r.by_day?.[d] ?? 0 }))]} />
          </Card>
        </div>
      )}
      {tab === 'free' && (
        <Card>
          <div className="mb-3 flex gap-2">
            <Input type="date" aria-label={t('common.date')} value={freeQ.date} onChange={(e) => setFreeQ({ ...freeQ, date: e.target.value })} className="w-44" />
            <Select aria-label={t('timetable.period')} value={freeQ.period_seq} onChange={(e) => setFreeQ({ ...freeQ, period_seq: e.target.value })} options={(grid.data?.periods ?? [{ teaching_index: 1, label: '1' }]).map((p: any) => ({ value: String(p.teaching_index), label: p.label }))} className="w-40" />
          </div>
          <Table rows={free.data} columns={[{ key: 'full_name', header: t('common.person') }, { key: 'department', header: t('common.department') }, { key: 'periods_today', header: t('timetable.periodsToday') }]} />
        </Card>
      )}
      <Modal open={publishOpen} onClose={() => setPublishOpen(false)} title={t('timetable.publish')}>
        <Field label={t('timetable.effectiveFrom')}>
          <Input type="date" value={effective} onChange={(e) => setEffective(e.target.value)} />
        </Field>
        <p className="mb-3 text-xs text-slate-500">{t('timetable.publishHint')}</p>
        <ErrorBox error={a.error} />
        <Button disabled={a.busy} onClick={async () => (await a.run(() => post(`/timetable/versions/${version}/publish`, { effective_from: effective }))) && (setPublishOpen(false), versions.reload(), grid.reload())} data-testid="publish-confirm">
          {t('timetable.publish')}
        </Button>
      </Modal>
      <Modal open={!!clashes} onClose={() => setClashes(null)} title={t('timetable.clashes')}>
        <ul className="mb-3 list-disc pl-5 text-sm">
          {(clashes?.list ?? []).map((c, i) => (
            <li key={i}>{t(`clash.${c.type}`)}</li>
          ))}
        </ul>
        {clashes?.delta && (
          <p className="mb-3 text-sm">
            <DeltaChips delta={clashes.delta} />
          </p>
        )}
        <div className="flex gap-2">
          <Button
            variant="danger"
            onClick={async () => {
              const c = clashes!;
              setClashes(null);
              if (await a.run(() => post(`/timetable/versions/${v.id}/edit`, { op: 'move', entry_id: c.entry, day: c.day, period_seq: c.seq, force: true }))) await grid.reload();
            }}
          >
            {t('timetable.moveAnyway')}
          </Button>
          <Button variant="secondary" onClick={() => setClashes(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      </Modal>
      <Modal open={!!icsPath} onClose={() => setIcsPath(null)} title={t('tto.export.ics')}>
        <p className="mb-2 text-sm text-slate-600">{t('tto.export.icsHint')}</p>
        <Input readOnly value={icsPath ? `${typeof window === 'undefined' ? '' : window.location.origin}${icsPath}` : ''} onFocus={(e) => e.target.select()} data-testid="ics-url" />
      </Modal>
    </div>
  );
}
