'use client';
/**
 * Specialty panel under a lesson plan: quality & alignment (Bloom meter, objective-to-assessment check, rubric score,
 * curriculum tags, warm-up from reflections, groups, bilingual notes), materials (generate, view, print), coordinator
 * inline comments per section, and plan-bank ratings / "what worked" / sharing across branches.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Select, Tabs, Textarea, cx, useAction } from '@/components/ui';
import { BloomMeter, MATERIAL_KINDS, MaterialView, QualityBars, TagLine, type BloomBalanceV, type MaterialV } from './parts';

interface Insights {
  daily: boolean;
  quality: { auto: { scores: Record<string, number>; total: number; notes: string[] }; reviewer: { reviewer_name: string; total: number; alignment: number; timing: number; differentiation: number; assessment: number; note: string | null }[] };
  bloom: { plan: BloomBalanceV; materials: BloomBalanceV; target: number };
  alignment: { plan: { assessed: number[]; unassessed: number[]; pct: number }; with_materials: { assessed: number[]; unassessed: number[]; pct: number }; objectives: string[] };
  tags: { board: string | null; outcomes: { code: string; text: string; used: boolean }[]; competencies: string[]; nep_elements: string[]; command_words: string[]; assessment_objectives: string[]; learning_objective_codes: string[] };
  warm_up: { kind: string; minutes: number; activity: string; because: string } | null;
  groups: { key: string; size: number; activity: string }[] | null;
  bilingual: { language: string; notes: string[] } | null;
  can_review: boolean;
}

export function PlanSpecialty({ plan, sections }: { plan: { id: string; staff_id: string; status: string; in_bank: boolean; share_with_group?: boolean; can_review: boolean; level: string }; sections: { key: string; name: string }[] }) {
  const { t, me } = useApp();
  const [tab, setTab] = useState('quality');
  const owner = me?.staff.id === plan.staff_id;
  const tabs = [
    { value: 'quality', label: t('lesson2.tab.quality') },
    { value: 'materials', label: t('lesson2.tab.materials') },
    { value: 'comments', label: t('lesson2.tab.comments') },
    ...(plan.in_bank ? [{ value: 'bank', label: t('lesson2.tab.bank') }] : []),
  ];
  return (
    <Card title={t('lesson2.panel.title')} className="mt-4">
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'quality' && <QualityTab planId={plan.id} canScore={plan.can_review} />}
      {tab === 'materials' && <MaterialsTab planId={plan.id} canGenerate={owner || plan.can_review} />}
      {tab === 'comments' && <CommentsTab planId={plan.id} sections={sections} canComment={owner || plan.can_review} />}
      {tab === 'bank' && <BankTab planId={plan.id} owner={owner} shared={!!plan.share_with_group} />}
    </Card>
  );
}

function QualityTab({ planId, canScore }: { planId: string; canScore: boolean }) {
  const { t } = useApp();
  const ins = useApi<Insights>(`/lesson-plans/${planId}/insights`);
  const a = useAction();
  const [s, setS] = useState({ alignment: 3, timing: 3, differentiation: 3, assessment: 3, note: '' });
  if (!ins.data) return ins.error ? <ErrorBox error={ins.error} /> : <Loading />;
  const d = ins.data;
  if (!d.daily) return <p className="text-sm text-slate-500">{t('lesson2.quality.notDaily')}</p>;
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className="space-y-4">
        <div>
          <h4 className="mb-2 text-sm font-semibold">{t('lesson2.quality.auto')}</h4>
          <QualityBars scores={d.quality.auto.scores} total={d.quality.auto.total} />
          {d.quality.auto.notes.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-amber-800">{d.quality.auto.notes.map((n) => <li key={n}>{t(n)}</li>)}</ul>}
        </div>
        {d.quality.reviewer.map((r, k) => (
          <p key={k} className="text-xs text-slate-600">{t('lesson2.quality.byReviewer', { who: r.reviewer_name, total: r.total })}{r.note ? ` · ${r.note}` : ''}</p>
        ))}
        {canScore && (
          <div className="rounded border border-slate-200 p-2">
            <h4 className="mb-2 text-sm font-semibold">{t('lesson2.quality.yourScore')}</h4>
            <div className="grid grid-cols-2 gap-2">
              {(['alignment', 'timing', 'differentiation', 'assessment'] as const).map((c) => (
                <Field key={c} label={t(`lesson2.quality.${c}`)}>
                  <Select value={String(s[c])} onChange={(e) => setS({ ...s, [c]: Number(e.target.value) })} options={[0, 1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) }))} />
                </Field>
              ))}
            </div>
            <Field label={t('approvals.comment')}><Input value={s.note} onChange={(e) => setS({ ...s, note: e.target.value })} /></Field>
            <Button size="sm" className="mt-2" disabled={a.busy} onClick={async () => (await a.run(() => post(`/lesson-plans/${planId}/quality`, { ...s, note: s.note || undefined }))) && ins.reload()}>{t('lesson2.quality.save')}</Button>
            <ErrorBox error={a.error} />
          </div>
        )}
      </div>
      <div className="space-y-4">
        <BloomMeter balance={d.bloom.plan} target={d.bloom.target} label={t('lesson2.bloom.plan')} />
        {d.bloom.materials.total > 0 && <BloomMeter balance={d.bloom.materials} target={d.bloom.target} label={t('lesson2.bloom.materials')} />}
        <div data-testid="alignment-check">
          <h4 className="mb-1 text-sm font-semibold">{t('lesson2.align.title')}</h4>
          <ul className="space-y-1 text-sm">
            {d.alignment.objectives.map((o, k) => {
              const inPlan = d.alignment.plan.assessed.includes(k);
              const inAll = d.alignment.with_materials.assessed.includes(k);
              return (
                <li key={k} className="flex items-start gap-2">
                  <Badge tone={inPlan ? 'green' : inAll ? 'blue' : 'red'}>{inPlan ? t('lesson2.align.assessed') : inAll ? t('lesson2.align.inMaterials') : t('lesson2.align.notAssessed')}</Badge>
                  <span>{o}</span>
                </li>
              );
            })}
          </ul>
        </div>
        <div>
          <h4 className="mb-1 text-sm font-semibold">{t('lesson2.tags.title')}</h4>
          <ul className="mb-2 space-y-0.5 text-xs">
            {d.tags.outcomes.map((o) => <li key={o.code} className={cx(o.used ? 'text-slate-800' : 'text-slate-400')}>{o.used ? '✓' : '·'} {o.code}: {o.text}</li>)}
          </ul>
          <TagLine tags={d.tags} />
        </div>
        {d.warm_up && (
          <div className="rounded border border-teal-200 bg-teal-50 p-2 text-sm" data-testid="warm-up">
            <p className="font-semibold">{t(`lesson2.warmUp.${d.warm_up.kind}`)} · {t('lesson2.material.minutes', { n: d.warm_up.minutes })}</p>
            <p>{d.warm_up.activity}</p>
            <p className="text-xs text-slate-600">{d.warm_up.because}</p>
          </div>
        )}
        {d.groups && d.groups.length > 0 && (
          <div>
            <h4 className="mb-1 text-sm font-semibold">{t('lesson2.groups.title')}</h4>
            <ul className="space-y-1 text-sm">{d.groups.map((g) => <li key={g.key}><Badge tone={g.key === 'support' ? 'amber' : g.key === 'core' ? 'blue' : 'purple'}>{t(`lesson2.tier.${g.key}`)} · {t('lesson2.groups.students', { n: g.size })}</Badge> {g.activity}</li>)}</ul>
          </div>
        )}
        {d.bilingual && (
          <div>
            <h4 className="mb-1 text-sm font-semibold">{t('lesson2.bilingual.title', { lang: t(`lang.${d.bilingual.language}`) })}</h4>
            <ul className="list-disc pl-5 text-sm">{d.bilingual.notes.map((n, k) => <li key={k}>{n}</li>)}</ul>
          </div>
        )}
      </div>
    </div>
  );
}

function MaterialsTab({ planId, canGenerate }: { planId: string; canGenerate: boolean }) {
  const { t } = useApp();
  const list = useApi<{ id: string; kind: string; content: MaterialV; version: number; bank_question_ids: string[] }[]>(`/lesson-plans/${planId}/materials`);
  const a = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const [answers, setAnswers] = useState(true);
  const quote = useApi<{ credits: number; balance: number }>(canGenerate ? '/lesson-plans/quote?action=lesson_material' : null);
  const have = new Map((list.data ?? []).map((m) => [m.kind, m]));
  return (
    <div className="space-y-3">
      {canGenerate && (
        <>
          <div className="flex flex-wrap gap-1" data-testid="material-buttons">
            {MATERIAL_KINDS.map((k) => (
              <Button key={k} size="sm" variant={have.has(k) ? 'secondary' : 'primary'} disabled={a.busy} onClick={async () => { const r = await a.run(() => post(`/lesson-plans/${planId}/materials`, { kind: k, link_to_bank: true })); if (r) { await list.reload(); setOpen(k); } }}>
                {have.has(k) ? t('lesson2.material.regenerate', { kind: t(`lesson2.kind.${k}`) }) : t(`lesson2.kind.${k}`)}
              </Button>
            ))}
          </div>
          {quote.data && <p className="text-xs text-slate-500">{t('ai.quote', { credits: quote.data.credits, balance: quote.data.balance })}</p>}
          <ErrorBox error={a.error} />
        </>
      )}
      {!list.data ? <Loading /> : !list.data.length ? <p className="text-sm text-slate-500">{t('lesson2.material.none')}</p> : (
        <ul className="divide-y divide-slate-100 rounded border border-slate-200">
          {list.data.map((m) => (
            <li key={m.kind} className="p-2">
              <div className="flex flex-wrap items-center gap-2">
                <button className="font-medium text-brand-700" onClick={() => setOpen(open === m.kind ? null : m.kind)}>{t(`lesson2.kind.${m.kind}`)}</button>
                <Badge>{t('lesson2.material.version', { n: m.version })}</Badge>
                {m.bank_question_ids.length > 0 && <Badge tone="blue">{t('lesson2.material.inBank', { n: m.bank_question_ids.length })}</Badge>}
                <Link className="ml-auto text-sm text-brand-700 underline" href={`/os/lesson-plans/${planId}/print?kind=${m.kind}`} target="_blank">{t('lesson2.print')}</Link>
              </div>
              {open === m.kind && (
                <div className="mt-2">
                  <label className="mb-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={answers} onChange={(e) => setAnswers(e.target.checked)} /> {t('lesson2.material.showAnswers')}</label>
                  <MaterialView m={m.content} answers={answers} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {(list.data?.length ?? 0) > 0 && <Link href={`/os/lesson-plans/${planId}/print?kind=all`} target="_blank" className="text-sm text-brand-700 underline">{t('lesson2.printAll')}</Link>}
    </div>
  );
}

function CommentsTab({ planId, sections, canComment }: { planId: string; sections: { key: string; name: string }[]; canComment: boolean }) {
  const { t } = useApp();
  const list = useApi<{ id: string; section_key: string; body: string; author: string; created_at: string; resolved_at: string | null; parent_id: string | null }[]>(`/lesson-plans/${planId}/comments`);
  const a = useAction();
  const [f, setF] = useState({ section_key: sections[0]?.key ?? 'objectives', body: '' });
  return (
    <div className="space-y-3">
      {sections.map((s) => {
        const cs = (list.data ?? []).filter((c) => c.section_key === s.key);
        if (!cs.length) return null;
        return (
          <div key={s.key}>
            <h4 className="text-sm font-semibold">{s.name}</h4>
            <ul className="space-y-1">
              {cs.map((c) => (
                <li key={c.id} className={cx('rounded p-2 text-sm', c.resolved_at ? 'bg-slate-50 text-slate-500 line-through' : 'bg-amber-50')} data-testid="plan-comment">
                  <span className="font-medium">{c.author}</span>: {c.body}
                  {!c.resolved_at && canComment && <button className="ml-2 text-xs text-brand-700 underline" onClick={async () => (await a.run(() => post(`/planning/comments/${c.id}/resolve`))) && list.reload()}>{t('lesson2.comment.resolve')}</button>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {list.data && !list.data.length && <p className="text-sm text-slate-500">{t('lesson2.comment.none')}</p>}
      {canComment && (
        <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await a.run(() => post(`/lesson-plans/${planId}/comments`, f))) { setF({ ...f, body: '' }); list.reload(); } }}>
          <Field label={t('lesson2.comment.section')}><Select value={f.section_key} onChange={(e) => setF({ ...f, section_key: e.target.value })} options={sections.map((s) => ({ value: s.key, label: s.name }))} /></Field>
          <Field label={t('lesson2.comment.body')}><Textarea name="comment" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          <Button size="sm" disabled={a.busy || !f.body.trim()}>{t('lesson2.comment.add')}</Button>
          <ErrorBox error={a.error} />
        </form>
      )}
    </div>
  );
}

function BankTab({ planId, owner, shared }: { planId: string; owner: boolean; shared: boolean }) {
  const { t } = useApp();
  const fb = useApi<{ rating: number; what_worked: string | null; teacher: string; branch: string | null }[]>(`/lesson-plans/${planId}/bank-feedback`);
  const a = useAction();
  const [f, setF] = useState({ rating: '5', what_worked: '' });
  const [share, setShare] = useState(shared);
  return (
    <div className="space-y-3">
      {owner && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={share} onChange={async (e) => { const v = e.target.checked; if (await a.run(() => post(`/lesson-plans/${planId}/share`, { share: v }))) setShare(v); }} />
          {t('lesson2.bank.shareGroup')}
        </label>
      )}
      <ul className="space-y-1 text-sm">
        {(fb.data ?? []).map((x, k) => <li key={k} className="rounded bg-slate-50 p-2"><span className="text-amber-600">{'★'.repeat(x.rating)}</span> {x.teacher}{x.branch ? ` · ${x.branch}` : ''}{x.what_worked ? ` — ${x.what_worked}` : ''}</li>)}
      </ul>
      {fb.data && !fb.data.length && <p className="text-sm text-slate-500">{t('lesson2.bank.noFeedback')}</p>}
      {!owner && (
        <div className="space-y-2">
          <Field label={t('plans.rating')}><Select value={f.rating} onChange={(e) => setF({ ...f, rating: e.target.value })} options={[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: '★'.repeat(n) }))} /></Field>
          <Field label={t('lesson2.bank.whatWorked')}><Textarea value={f.what_worked} onChange={(e) => setF({ ...f, what_worked: e.target.value })} /></Field>
          <Button size="sm" disabled={a.busy} onClick={async () => (await a.run(() => post(`/lesson-plans/${planId}/bank-feedback`, { rating: Number(f.rating), what_worked: f.what_worked || undefined }))) && fb.reload()}>{t('lesson2.bank.rate')}</Button>
        </div>
      )}
      <ErrorBox error={a.error} />
    </div>
  );
}
