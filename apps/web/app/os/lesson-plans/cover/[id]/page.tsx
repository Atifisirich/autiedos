'use client';
/**
 * Substitute-ready view (phone first): the covering teacher sees the period, the absent teacher's plan or the generated
 * cover lesson, its materials and what the class did recently, then taps "lesson delivered" (or "could not") with a
 * short note that goes back to the original teacher and logs the class for coverage.
 */
import { use, useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { Badge, Button, Card, DateText, ErrorBox, Input, Loading, PageHeader, useAction } from '@/components/ui';
import { MaterialView, type MaterialV } from '@/components/lesson2/parts';
import { ValueView } from '@/components/value-editor';

interface CoverData {
  substitution: { id: string; date: string; period_seq: number; section: string; subject: string | null; absent_name: string; status: string; starts_at: string | null; ends_at: string | null };
  plan: { id: string; kind: 'cover_lesson' | 'teacher_plan'; topic: string | null; chapter: string | null; minutes: number; content: Record<string, any> } | null;
  materials: { kind: string; content: MaterialV }[];
  recent_topics: { date: string; topic: string | null }[];
  handoff: { delivered: boolean | null; note: string | null; delivered_at: string | null } | null;
  can_mark: boolean;
}

export default function CoverView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t } = useApp();
  const d = useApi<CoverData>(`/planning/cover/${id}`);
  const a = useAction();
  const [note, setNote] = useState('');
  const [covered, setCovered] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  if (!d.data) return d.error ? <ErrorBox error={d.error} /> : <Loading />;
  const s = d.data.substitution;
  const plan = d.data.plan;
  const lesson = plan?.content.cover_lesson as { title: string; summary: string; steps: { minutes: number; do: string }[]; questions: { question: string; answer: string }[]; materials: string[]; if_time: string } | undefined;
  const flow = plan?.content.flow as { phase: string; minutes: number; teacher_activity: string; student_activity: string }[] | undefined;
  const mark = async (delivered: boolean) => (await a.run(() => post(`/planning/cover/${id}/delivered`, { delivered, note: note || undefined, covered_until: covered || undefined }))) && d.reload();
  return (
    <div className="mx-auto max-w-xl" data-testid="cover-view">
      <PageHeader title={`${s.subject ?? ''} · ${s.section}`} subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone="purple">{t('lesson2.cover.badge')}</Badge><DateText value={s.date} /> · {t('lesson2.reflect.period', { n: s.period_seq })}{s.starts_at ? ` · ${s.starts_at}–${s.ends_at}` : ''}</span>} />
      <Card className="mb-3">
        <p className="text-sm">{t('lesson2.cover.for', { who: s.absent_name })}</p>
        {d.data.recent_topics.length > 0 && (
          <div className="mt-2 text-sm">
            <p className="font-medium">{t('lesson2.cover.recent')}</p>
            <ul className="list-disc pl-5 text-slate-700">{d.data.recent_topics.map((r, k) => <li key={k}><DateText value={r.date} /> · {r.topic ?? '—'}</li>)}</ul>
          </div>
        )}
      </Card>
      {!plan && <Card className="mb-3">{t('lesson2.cover.noPlan')}</Card>}
      {plan && lesson && (
        <Card title={t('lesson2.cover.lessonTitle')} className="mb-3">
          <div className="space-y-2 text-sm" data-testid="cover-lesson">
            <p className="font-semibold">{lesson.title}</p>
            <p>{lesson.summary}</p>
            <ol className="space-y-1">{lesson.steps.map((st, k) => <li key={k} className="flex gap-2"><span className="w-14 shrink-0 text-xs text-slate-500">{t('lesson2.material.minutes', { n: st.minutes })}</span><span>{st.do}</span></li>)}</ol>
            <h4 className="font-semibold">{t('lesson2.cover.questions')}</h4>
            <ol className="list-decimal space-y-1 pl-5">{lesson.questions.map((q, k) => <li key={k}>{q.question}<span className="block text-xs text-green-800">{t('lesson2.material.answer')}: {q.answer}</span></li>)}</ol>
            {lesson.if_time && <p className="text-xs text-slate-600">{t('lesson2.cover.ifTime')}: {lesson.if_time}</p>}
          </div>
        </Card>
      )}
      {plan && !lesson && (
        <Card title={plan.topic ?? t('lesson2.cover.teacherPlan')} className="mb-3">
          <div className="space-y-2 text-sm" data-testid="cover-teacher-plan">
            {flow ? (
              <ol className="space-y-1">{flow.map((f, k) => <li key={k} className="flex gap-2"><span className="w-14 shrink-0 text-xs text-slate-500">{t('lesson2.material.minutes', { n: f.minutes })}</span><span>{f.teacher_activity}</span></li>)}</ol>
            ) : (
              <ValueView value={plan.content.cover ?? plan.content} />
            )}
            {Array.isArray(plan.content.exit_ticket) && plan.content.exit_ticket.length > 0 && (
              <>
                <h4 className="font-semibold">{t('planField.exit_ticket')}</h4>
                <ValueView value={plan.content.exit_ticket} />
              </>
            )}
          </div>
        </Card>
      )}
      {d.data.materials.length > 0 && (
        <Card title={t('lesson2.tab.materials')} className="mb-3">
          <ul className="space-y-2">
            {d.data.materials.map((m) => (
              <li key={m.kind}>
                <button className="font-medium text-brand-700" onClick={() => setOpen(open === m.kind ? null : m.kind)}>{t(`lesson2.kind.${m.kind}`)}</button>
                {plan && <Link className="ml-3 text-xs text-brand-700 underline" href={`/os/lesson-plans/${plan.id}/print?kind=${m.kind}`} target="_blank">{t('lesson2.print')}</Link>}
                {open === m.kind && <div className="mt-2"><MaterialView m={m.content} answers /></div>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title={t('lesson2.cover.handoff')}>
        {d.data.handoff?.delivered_at ? (
          <p className="text-sm" data-testid="cover-delivered">
            {d.data.handoff.delivered ? t('lesson2.cover.deliveredAt') : t('lesson2.cover.notDeliveredAt')} <DateText value={d.data.handoff.delivered_at} withTime />{d.data.handoff.note ? ` · ${d.data.handoff.note}` : ''}
          </p>
        ) : d.data.can_mark ? (
          <div className="space-y-2">
            <Input name="covered" placeholder={t('lesson2.cover.coveredHint')} aria-label={t('lesson2.cover.covered')} value={covered} onChange={(e) => setCovered(e.target.value)} />
            <Input name="note" placeholder={t('lesson2.cover.noteHint')} aria-label={t('lesson2.cover.note')} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <Button className="min-h-[52px]" disabled={a.busy} onClick={() => mark(true)} data-testid="cover-mark-delivered">{t('lesson2.cover.delivered')}</Button>
              <Button className="min-h-[52px]" variant="secondary" disabled={a.busy} onClick={() => mark(false)}>{t('lesson2.cover.notDelivered')}</Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-500">{t('lesson2.cover.waiting')}</p>
        )}
        <ErrorBox error={a.error} />
      </Card>
    </div>
  );
}
