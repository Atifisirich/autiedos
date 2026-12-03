'use client';
/**
 * Coordinator dashboard (lesson planning specialty): plans due / late / missing and their quality, the review queue
 * against the SLA, coverage by teacher and subject from the pacing forecasts, reflection signals (weak exit tickets),
 * and how cover periods went. Works at phone width (cards stack, tables scroll inside their card).
 */
import { useRouter } from 'next/navigation';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { Badge, Button, Card, ErrorBox, Loading, PageHeader, Stat, Table, useAction } from '@/components/ui';
import { StatusPill } from '@/components/lesson2/parts';

interface Dash {
  totals: { due: number; late: number; missing: number; in_review: number; sla_breached: number; avg_quality: number | null; classes_behind: number; weak_signals: number };
  plans: { staff_id: string; teacher: string; due: number; submitted_on_time: number; late: number; missing: number; in_review: number; returned: number; quality: number | null }[];
  queue: { id: string; teacher: string; subject: string; topic: string | null; hours: number; status: string }[];
  coverage: { section_id: string; subject_id: string; section: string; subject: string; teacher: string | null; status: string | null; days_behind: number | null; pct: number | null; first_slip: { name: string; exam: string } | null }[];
  by_subject: { subject: string; classes: number; behind: number; critical: number; avg_pct: number }[];
  by_teacher: { teacher: string; classes: number; at_risk: number; max_days_behind: number }[];
  signals: { section_id: string; subject_id: string; section: string; subject: string; lessons: number; avg_correct: number | null; ran_over: number; reteach: number }[];
  covers: { assigned: number; opened: number; delivered: number };
  policy: { review_sla_hours: number; reflection_low_pct: number; at_risk_days: number };
}

export default function Dashboard() {
  const { t, can } = useApp();
  const router = useRouter();
  const d = useApi<Dash>('/planning/dashboard');
  const a = useAction();
  if (!d.data) return d.error ? <ErrorBox error={d.error} /> : <Loading />;
  const x = d.data;
  return (
    <div data-testid="coordinator-dashboard">
      <PageHeader
        title={t('lesson2.dash.title')}
        subtitle={t('lesson2.dash.subtitle')}
        actions={
          <>
            <Button variant="secondary" disabled={a.busy} onClick={async () => (await a.run(() => post('/planning/pacing/refresh'))) && d.reload()}>{t('lesson2.dash.refresh')}</Button>
            {can('lesson_planner', 'configure') && <Button variant="secondary" onClick={() => router.push('/os/lesson-plans/policy')}>{t('lesson2.policy.title')}</Button>}
          </>
        }
      />
      <ErrorBox error={a.error} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t('lesson2.dash.due')} value={x.totals.due} />
        <Stat label={t('lesson2.dash.lateMissing')} value={`${x.totals.late} / ${x.totals.missing}`} tone={x.totals.missing ? 'red' : x.totals.late ? 'amber' : 'green'} />
        <Stat label={t('lesson2.dash.inReview')} value={t('lesson2.dash.slaValue', { n: x.totals.in_review, late: x.totals.sla_breached })} tone={x.totals.sla_breached ? 'amber' : undefined} />
        <Stat label={t('lesson2.dash.quality')} value={x.totals.avg_quality ?? '—'} tone={x.totals.avg_quality != null && x.totals.avg_quality < 60 ? 'amber' : undefined} />
        <Stat label={t('lesson2.dash.classesBehind')} value={x.totals.classes_behind} tone={x.totals.classes_behind ? 'amber' : 'green'} href="/os/lesson-plans/pacing" />
        <Stat label={t('lesson2.dash.weakSignals')} value={x.totals.weak_signals} tone={x.totals.weak_signals ? 'amber' : undefined} />
        <Stat label={t('lesson2.dash.covers')} value={t('lesson2.dash.coversValue', { delivered: x.covers.delivered, assigned: x.covers.assigned })} />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title={t('lesson2.dash.plansByTeacher')}>
          <Table rows={x.plans} rowKey={(r) => r.staff_id} columns={[
            { key: 'teacher', header: t('common.person') },
            { key: 'due', header: t('lesson2.dash.due') },
            { key: 'submitted_on_time', header: t('lesson2.dash.onTime') },
            { key: 'late', header: t('lesson2.dash.late'), render: (r) => (r.late ? <Badge tone="amber">{r.late}</Badge> : '0') },
            { key: 'missing', header: t('lesson2.dash.missing'), render: (r) => (r.missing ? <Badge tone="red">{r.missing}</Badge> : '0') },
            { key: 'quality', header: t('lesson2.dash.quality'), render: (r) => r.quality ?? '—' },
          ]} />
        </Card>
        <Card title={t('lesson2.dash.queue', { hours: x.policy.review_sla_hours })}>
          <Table rows={x.queue} onRow={(r) => router.push(`/os/lesson-plans/${r.id}`)} columns={[
            { key: 'teacher', header: t('common.person') },
            { key: 'subject', header: t('common.subject') },
            { key: 'topic', header: t('plans.topic'), render: (r) => r.topic ?? '—' },
            { key: 'hours', header: t('lesson2.dash.waiting'), render: (r) => <Badge tone={r.hours >= x.policy.review_sla_hours ? 'red' : 'gray'}>{t('lesson2.dash.hours', { n: r.hours })}</Badge> },
          ]} />
        </Card>
        <Card title={t('lesson2.dash.coverageBySubject')}>
          <Table rows={x.by_subject} rowKey={(r) => r.subject} columns={[
            { key: 'subject', header: t('common.subject') },
            { key: 'classes', header: t('lesson2.pacing.classes') },
            { key: 'avg_pct', header: t('coverage.pct'), render: (r) => `${r.avg_pct}%` },
            { key: 'behind', header: t('lesson2.dash.behind') },
            { key: 'critical', header: t('coverage.status.critical') },
          ]} />
        </Card>
        <Card title={t('lesson2.dash.coverageByTeacher')}>
          <Table rows={x.by_teacher} rowKey={(r) => r.teacher} columns={[
            { key: 'teacher', header: t('common.person') },
            { key: 'classes', header: t('lesson2.pacing.classes') },
            { key: 'at_risk', header: t('lesson2.dash.atRisk') },
            { key: 'max_days_behind', header: t('lesson2.pacing.daysBehind') },
          ]} />
        </Card>
        <Card title={t('lesson2.dash.classes')}>
          <Table rows={x.coverage.slice(0, 20)} rowKey={(r) => `${r.section_id}:${r.subject_id}`} onRow={(r) => router.push(`/os/lesson-plans/pacing?section_id=${r.section_id}&subject_id=${r.subject_id}`)} columns={[
            { key: 'section', header: t('common.section') },
            { key: 'subject', header: t('common.subject') },
            { key: 'status', header: t('common.status'), render: (r) => <StatusPill status={r.status} /> },
            { key: 'days_behind', header: t('lesson2.pacing.daysBehind'), render: (r) => r.days_behind ?? '—' },
            { key: 'first_slip', header: t('lesson2.pacing.firstSlip'), render: (r) => (r.first_slip ? t('lesson2.pacing.slipShort', { chapter: r.first_slip.name, exam: r.first_slip.exam }) : '—') },
          ]} />
        </Card>
        <Card title={t('lesson2.dash.signals', { pct: x.policy.reflection_low_pct })}>
          <Table rows={x.signals} rowKey={(r) => `${r.section_id}:${r.subject_id}`} columns={[
            { key: 'section', header: t('common.section') },
            { key: 'subject', header: t('common.subject') },
            { key: 'lessons', header: t('lesson2.dash.lessons') },
            { key: 'avg_correct', header: t('lesson2.dash.avgCorrect'), render: (r) => (r.avg_correct == null ? '—' : <Badge tone={r.avg_correct < x.policy.reflection_low_pct ? 'red' : 'green'}>{`${r.avg_correct}%`}</Badge>) },
            { key: 'ran_over', header: t('lesson2.dash.ranOver') },
            { key: 'reteach', header: t('lesson2.dash.reteach') },
          ]} />
        </Card>
      </div>
    </div>
  );
}
