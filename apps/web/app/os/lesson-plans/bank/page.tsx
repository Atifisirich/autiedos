'use client';
/**
 * Plan bank (specialty): search this branch or every branch that shared, ratings and quality, and the year-rollover
 * copy-forward: pick plans, copy them as drafts onto the latest curriculum map and see what changed in the curriculum.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { Badge, Button, Card, ErrorBox, Input, PageHeader, Table, Tabs, useAction } from '@/components/ui';

interface BankRow { id: string; subject_name: string; topic_name: string | null; chapter_name: string | null; class_name: string | null; teacher_name: string; branch: string; rating_sum: number; rating_count: number; usage_count: number; materials: number; quality: number | null; share_with_group: boolean }
interface Diff { added: string[]; removed: string[]; periodsChanged: { name: string; from: number; to: number }[]; topicsAdded: { chapter: string; topic: string }[]; topicsRemoved: { chapter: string; topic: string }[]; outcomesChanged: { chapter: string; topic: string; added: string[]; removed: string[] }[]; unchanged: number; syllabus_year: string }

export default function Bank() {
  const { t, can } = useApp();
  const router = useRouter();
  const [scope, setScope] = useState('branch');
  const [q, setQ] = useState('');
  const list = useApi<BankRow[]>(`/planning/bank?scope=${scope}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const [picked, setPicked] = useState<string[]>([]);
  const [result, setResult] = useState<{ created: { id: string; topic_mapped: boolean; chapter: string | null }[]; diffs: Diff[] } | null>(null);
  const a = useAction();
  return (
    <div>
      <PageHeader title={t('plans.bank')} subtitle={t('lesson2.bank.subtitle')} />
      <Tabs value={scope} onChange={setScope} tabs={[{ value: 'branch', label: t('lesson2.bank.branch') }, { value: 'group', label: t('lesson2.bank.group') }]} />
      <Card actions={<Input placeholder={t('common.search')} aria-label={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />}>
        <Table
          rows={list.data}
          onRow={(r) => router.push(`/os/lesson-plans/${r.id}`)}
          columns={[
            ...(can('lesson_planner', 'create') ? [{ key: 'pick', header: t('lesson2.bank.pick'), render: (r: BankRow) => <input type="checkbox" aria-label={t('lesson2.bank.pick')} checked={picked.includes(r.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))} /> }] : []),
            { key: 'subject_name', header: t('common.subject') },
            { key: 'class_name', header: t('lesson2.bank.class'), render: (r: BankRow) => r.class_name ?? '—' },
            { key: 'chapter_name', header: t('plans.chapter'), render: (r: BankRow) => r.chapter_name ?? '—' },
            { key: 'topic_name', header: t('plans.topic'), render: (r: BankRow) => r.topic_name ?? '—' },
            { key: 'teacher_name', header: t('common.person'), render: (r: BankRow) => (scope === 'group' ? `${r.teacher_name} · ${r.branch}` : r.teacher_name) },
            { key: 'rating', header: t('plans.rating'), render: (r: BankRow) => (r.rating_count ? `${(r.rating_sum / r.rating_count).toFixed(1)} ★ (${r.usage_count})` : '—') },
            { key: 'quality', header: t('lesson2.dash.quality'), render: (r: BankRow) => r.quality ?? '—' },
            { key: 'materials', header: t('lesson2.tab.materials'), render: (r: BankRow) => (r.materials ? <Badge tone="blue">{r.materials}</Badge> : '—') },
          ]}
        />
      </Card>
      {can('lesson_planner', 'create') && (
        <Card title={t('lesson2.bank.copyForward')} className="mt-4">
          <p className="mb-2 text-sm text-slate-600">{t('lesson2.bank.copyForwardHint')}</p>
          <Button disabled={!picked.length || a.busy} onClick={async () => { const r = await a.run(() => post('/planning/copy-forward', { plan_ids: picked })); if (r) { setResult(r); setPicked([]); } }}>{t('lesson2.bank.copyN', { n: picked.length })}</Button>
          <ErrorBox error={a.error} />
          {result && (
            <div className="mt-3 space-y-2 text-sm" data-testid="copy-forward-result">
              <p className="font-medium text-green-700">{t('lesson2.bank.copied', { n: result.created.length })}</p>
              <ul className="list-disc pl-5">{result.created.map((c) => <li key={c.id}><a className="text-brand-700 underline" href={`/os/lesson-plans/${c.id}`}>{c.chapter ?? c.id}</a>{!c.topic_mapped && <Badge tone="amber">{t('lesson2.bank.notMapped')}</Badge>}</li>)}</ul>
              {!result.diffs.length && <p className="text-slate-500">{t('lesson2.bank.sameMap')}</p>}
              {result.diffs.map((d, k) => (
                <div key={k} className="rounded border border-slate-200 p-2">
                  <p className="font-semibold">{t('lesson2.bank.diffTitle', { year: d.syllabus_year })}</p>
                  <ul className="list-disc pl-5 text-xs">
                    {d.added.map((x) => <li key={`a${x}`} className="text-green-700">{t('lesson2.diff.added', { name: x })}</li>)}
                    {d.removed.map((x) => <li key={`r${x}`} className="text-red-700">{t('lesson2.diff.removed', { name: x })}</li>)}
                    {d.periodsChanged.map((x) => <li key={`p${x.name}`}>{t('lesson2.diff.periods', { name: x.name, from: x.from, to: x.to })}</li>)}
                    {d.topicsAdded.map((x) => <li key={`ta${x.topic}`}>{t('lesson2.diff.topicAdded', { chapter: x.chapter, topic: x.topic })}</li>)}
                    {d.topicsRemoved.map((x) => <li key={`tr${x.topic}`}>{t('lesson2.diff.topicRemoved', { chapter: x.chapter, topic: x.topic })}</li>)}
                    {d.outcomesChanged.map((x) => <li key={`o${x.topic}`}>{t('lesson2.diff.outcomes', { topic: x.topic, added: x.added.length, removed: x.removed.length })}</li>)}
                    <li className="text-slate-500">{t('lesson2.diff.unchanged', { n: d.unchanged })}</li>
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
