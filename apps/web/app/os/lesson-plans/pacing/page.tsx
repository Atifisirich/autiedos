'use client';
/**
 * Pacing and coverage forecast (lesson planning specialty): the overview of classes (mine, or the branch for
 * coordinators), and for one section-subject the pacing guide on the real calendar, the live forecast and the
 * one-click catch-up plan with trade-offs.
 */
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { Badge, Button, Card, ErrorBox, Loading, Modal, PageHeader, Stat, Table, cx, useAction } from '@/components/ui';
import { DateOr, ForecastSentence, StatusPill, type ForecastV } from '@/components/lesson2/parts';

interface GuideItem {
  id: string;
  name: string;
  seq: number;
  periods: number;
  plannedPeriods: number;
  start: string | null;
  end: string | null;
  examBefore: string | null;
  optional: boolean;
}
interface Guide {
  id: string;
  items: GuideItem[];
  calendar: { total_periods: number; needed: number; spare: number; lost: Record<string, number>; exams: { name: string; start: string; end: string }[]; periods_by_weekday: Record<string, number>; compressed: { id: string; from: number; to: number }[] };
  forecast: ForecastV & { plannedToDate: number; taught: number; periodsBehind: number; totalPlanned: number };
  status: string | null;
}
interface CatchUp {
  gap: number;
  available: number;
  needed: number;
  deadline: string;
  deadline_kind: string;
  recommended: string | null;
  options: { kind: string; periodsSaved: number; closesGap: boolean; risk: string; extraPerWeek?: number; plan: { id: string; name: string; from: number; to: number; note: string }[]; tradeOffs: { key: string; vars?: Record<string, string | number> }[] }[];
  narrative: { summary: string; steps: string[] } | null;
  credits: number;
}

export default function PacingPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Pacing />
    </Suspense>
  );
}

function Pacing() {
  const { t } = useApp();
  const sp = useSearchParams();
  const router = useRouter();
  const sectionId = sp.get('section_id');
  const subjectId = sp.get('subject_id');
  const overview = useApi<{ id: string; section_id: string; subject_id: string; section: string; subject: string; teacher: string | null; status: string | null; days_behind: number | null; pct: number | null; first_slip: { name: string; exam: string } | null; projected_finish: string | null; pace: number | null }[]>(sectionId ? null : '/planning/pacing/overview');
  if (sectionId && subjectId) return <OneClass sectionId={sectionId} subjectId={subjectId} />;
  const rows = overview.data;
  return (
    <div>
      <PageHeader title={t('lesson2.pacing.title')} subtitle={t('lesson2.pacing.subtitle')} />
      <ErrorBox error={overview.error} />
      {rows && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={t('lesson2.pacing.classes')} value={rows.length} />
          <Stat label={t('coverage.status.on_track')} value={rows.filter((r) => r.status === 'on_track').length} tone="green" />
          <Stat label={t('coverage.status.at_risk')} value={rows.filter((r) => r.status === 'at_risk').length} tone="amber" />
          <Stat label={t('coverage.status.critical')} value={rows.filter((r) => r.status === 'critical').length} tone="red" />
        </div>
      )}
      <Card>
        <Table
          rows={rows}
          empty={t('lesson2.pacing.empty')}
          onRow={(r) => router.push(`/os/lesson-plans/pacing?section_id=${r.section_id}&subject_id=${r.subject_id}`)}
          columns={[
            { key: 'section', header: t('common.section') },
            { key: 'subject', header: t('common.subject') },
            { key: 'teacher', header: t('common.person') },
            { key: 'status', header: t('common.status'), render: (r) => <StatusPill status={r.status} /> },
            { key: 'days_behind', header: t('lesson2.pacing.daysBehind'), render: (r) => (r.days_behind == null ? '—' : r.days_behind > 0 ? t('lesson2.pacing.behindN', { n: r.days_behind }) : r.days_behind < 0 ? t('lesson2.pacing.aheadN', { n: -r.days_behind }) : t('lesson2.pacing.onPace')) },
            { key: 'pct', header: t('coverage.pct'), render: (r) => `${r.pct ?? 0}%` },
            { key: 'first_slip', header: t('lesson2.pacing.firstSlip'), render: (r) => (r.first_slip ? t('lesson2.pacing.slipShort', { chapter: r.first_slip.name, exam: r.first_slip.exam }) : '—') },
          ]}
        />
      </Card>
    </div>
  );
}

function OneClass({ sectionId, subjectId }: { sectionId: string; subjectId: string }) {
  const { t, can } = useApp();
  const g = useApi<{ guide: Guide | null; section: string; subject: string; today: string }>(`/planning/pacing?section_id=${sectionId}&subject_id=${subjectId}`);
  const a = useAction();
  const [cu, setCu] = useState<CatchUp | null>(null);
  const [deadline, setDeadline] = useState<'next_exam' | 'year_end'>('next_exam');
  if (!g.data) return g.error ? <ErrorBox error={g.error} /> : <Loading />;
  const d = g.data;
  if (!d.guide) return <Card>{t('lesson2.pacing.noMap')}</Card>;
  const f = d.guide.forecast;
  const cal = d.guide.calendar;
  const runCatchUp = async (narrate: boolean, choose?: string) => {
    const r = await a.run(() => post<CatchUp>('/planning/pacing/catch-up', { section_id: sectionId, subject_id: subjectId, deadline, narrate, choose }));
    if (r) setCu(r);
  };
  return (
    <div>
      <PageHeader title={`${d.subject} · ${d.section}`} subtitle={<StatusPill status={f.status} />} actions={<Button onClick={() => runCatchUp(false)} disabled={a.busy} data-testid="catch-up">{t('lesson2.catchUp.button')}</Button>} />
      <ErrorBox error={a.error} />
      <Card className="mb-4">
        <ForecastSentence f={f} section={d.section} subject={d.subject} />
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={t('coverage.pct')} value={`${f.pctCovered}%`} />
          <Stat label={t('lesson2.pacing.taughtPlanned')} value={`${f.taught} / ${f.plannedToDate}`} tone={f.periodsBehind > 0 ? 'amber' : 'green'} />
          <Stat label={t('lesson2.pacing.pace')} value={`${Math.round(f.pace * 100)}%`} tone={f.pace < 0.9 ? 'amber' : 'green'} />
          <Stat label={t('coverage.projected')} value={<DateOr value={f.projectedFinish} />} />
        </div>
      </Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title={t('lesson2.pacing.guide')} className="lg:col-span-2">
          <ol className="space-y-2" data-testid="pacing-guide">
            {f.chapters.map((c, k) => {
              const it = d.guide!.items.find((x) => x.id === c.id);
              return (
                <li key={c.id} className={cx('rounded border p-2 text-sm', c.done ? 'border-green-200 bg-green-50' : c.missesExam ? 'border-red-200 bg-red-50' : 'border-slate-200')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{k + 1}. {c.name}</span>
                    {it?.optional && <Badge tone="purple">{t('lesson2.pacing.optional')}</Badge>}
                    {c.done && <Badge tone="green">{t('lesson2.pacing.done')}</Badge>}
                    {c.missesExam && <Badge tone="red">{t('lesson2.pacing.missesExam', { exam: c.examBefore ?? '' })}</Badge>}
                    <span className="ml-auto text-xs text-slate-500">{t('plans.periodsN', { n: it?.plannedPeriods ?? 0 })}</span>
                  </div>
                  <div className="mt-1 grid grid-cols-1 gap-1 text-xs text-slate-600 sm:grid-cols-3">
                    <span>{t('lesson2.pacing.planned')}: <DateOr value={it?.start ?? null} /> → <DateOr value={c.plannedEnd} /></span>
                    {!c.done && <span>{t('lesson2.pacing.projected')}: <DateOr value={c.projectedEnd} /></span>}
                    {c.examBefore && <span>{t('lesson2.pacing.before', { exam: c.examBefore })}</span>}
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
        <div className="space-y-4">
          <Card title={t('lesson2.pacing.calendar')}>
            <ul className="space-y-1 text-sm">
              <li>{t('lesson2.pacing.totalPeriods', { n: cal.total_periods, need: cal.needed })}</li>
              {Object.entries(cal.lost ?? {}).filter(([, n]) => n > 0).map(([k, n]) => <li key={k}>{t(`lesson2.lost.${k}`, { n })}</li>)}
              {cal.spare < 0 && <li className="text-red-700">{t('lesson2.pacing.shortBy', { n: -cal.spare })}</li>}
              {cal.compressed?.length > 0 && <li className="text-amber-700">{t('lesson2.pacing.compressed', { n: cal.compressed.length })}</li>}
            </ul>
            <h4 className="mt-3 text-sm font-semibold">{t('lesson2.pacing.exams')}</h4>
            <ul className="text-sm">{(cal.exams ?? []).map((e) => <li key={e.start}>{e.name}: <DateOr value={e.start} /></li>)}</ul>
          </Card>
          {can('lesson_planner', 'create') && (
            <Card title={t('lesson2.pacing.rebuild')}>
              <p className="mb-2 text-xs text-slate-500">{t('lesson2.pacing.rebuildHint')}</p>
              <Button size="sm" variant="secondary" disabled={a.busy} onClick={async () => (await a.run(() => post('/planning/pacing/build', { section_id: sectionId, subject_id: subjectId, optional_chapter_ids: d.guide!.items.filter((i) => i.optional).map((i) => i.id) }))) && g.reload()}>{t('lesson2.pacing.rebuildNow')}</Button>
            </Card>
          )}
        </div>
      </div>
      <Modal open={!!cu} onClose={() => setCu(null)} title={t('lesson2.catchUp.title')} wide>
        {cu && (
          <div className="space-y-3" data-testid="catch-up-options">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>{t('lesson2.catchUp.gap', { gap: cu.gap, available: cu.available, needed: cu.needed })}</span>
              <select aria-label={t('lesson2.catchUp.deadline')} className="rounded border border-slate-300 text-sm" value={deadline} onChange={(e) => setDeadline(e.target.value as 'next_exam')}>
                <option value="next_exam">{t('lesson2.catchUp.nextExam')}</option>
                <option value="year_end">{t('lesson2.catchUp.yearEnd')}</option>
              </select>
              <Button size="sm" variant="ghost" onClick={() => runCatchUp(false)}>{t('lesson2.catchUp.recalc')}</Button>
            </div>
            {!cu.options.length && <p className="text-sm text-green-700">{t('lesson2.catchUp.noGap')}</p>}
            {cu.options.map((o) => (
              <div key={o.kind} className={cx('rounded border p-3', o.kind === cu.recommended ? 'border-brand-500 bg-brand-50' : 'border-slate-200')}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{t(`lesson2.catchUp.kind.${o.kind}`)}</span>
                  {o.kind === cu.recommended && <Badge tone="green">{t('lesson2.catchUp.recommended')}</Badge>}
                  <Badge tone={o.closesGap ? 'green' : 'amber'}>{o.closesGap ? t('lesson2.catchUp.closes') : t('lesson2.catchUp.partial')}</Badge>
                  <Badge tone={o.risk === 'low' ? 'green' : o.risk === 'medium' ? 'amber' : 'red'}>{t(`lesson2.risk.${o.risk}`)}</Badge>
                  <span className="text-xs text-slate-500">{t('lesson2.catchUp.saves', { n: o.periodsSaved })}</span>
                </div>
                <ul className="mt-1 list-disc pl-5 text-xs text-slate-700">{o.tradeOffs.map((x, k) => <li key={k}>{t(x.key, x.vars)}</li>)}</ul>
                <ul className="mt-1 text-xs text-slate-600">{o.plan.filter((p) => p.note !== 'unchanged' && !(p.note === 'merged' && p.from === p.to)).map((p) => <li key={p.id}>{p.name}: {p.from} → {p.to} ({t(`lesson2.change.${p.note}`)})</li>)}</ul>
                <Button size="sm" className="mt-2" variant="secondary" disabled={a.busy} onClick={() => runCatchUp(true, o.kind)}>{t('lesson2.catchUp.explain')}</Button>
              </div>
            ))}
            {cu.narrative && (
              <div className="rounded border border-teal-200 bg-teal-50 p-3 text-sm" data-testid="catch-up-narrative">
                <p className="font-medium">{cu.narrative.summary}</p>
                <ul className="mt-1 list-disc pl-5">{cu.narrative.steps.map((s, k) => <li key={k}>{s}</li>)}</ul>
                <p className="mt-1 text-xs text-slate-500">{t('ai.creditsUsed', { n: cu.credits })}</p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
