'use client';
/**
 * Print-friendly materials (no PDF library): a clean A4 page with the school name, class, subject and topic, the
 * material (student copy) and, on a separate page, the answer key. The browser's Print / Save as PDF does the rest.
 */
import { Suspense, use, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useApp } from '@/lib/app';
import { useApi } from '@/lib/api';
import { Button, DateText, ErrorBox, Loading } from '@/components/ui';
import { MaterialView, type MaterialV } from '@/components/lesson2/parts';

const PRINT_CSS = `
@page { size: A4; margin: 14mm; }
@media print {
  body * { visibility: hidden !important; }
  #print-root, #print-root * { visibility: visible !important; }
  #print-root { position: absolute; left: 0; top: 0; width: 100%; }
  .no-print { display: none !important; }
  .page-break { break-before: page; }
}`;

export default function PrintPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Loading />}>
      <Printable params={params} />
    </Suspense>
  );
}

function Printable({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, me } = useApp();
  const sp = useSearchParams();
  const kind = sp.get('kind') ?? 'all';
  const plan = useApi<{ subject_name: string; topic_name: string | null; section_name: string | null; plan_date: string | null; org: { name: string } | null; content: { objectives?: { text: string }[] } }>(`/lesson-plans/${id}`);
  const mats = useApi<{ kind: string; content: MaterialV }[]>(`/lesson-plans/${id}/materials`);
  const [key, setKey] = useState(true);
  if (!plan.data || !mats.data) return plan.error || mats.error ? <ErrorBox error={plan.error ?? mats.error} /> : <Loading />;
  const p = plan.data;
  const list = mats.data.filter((m) => kind === 'all' || m.kind === kind);
  const objectives = (p.content.objectives ?? []).map((o) => o.text);
  const header = (
    <header className="mb-3 border-b border-slate-400 pb-2">
      <p className="text-sm font-semibold">{p.org?.name ?? me?.org.name}</p>
      <p className="text-xs">{p.subject_name} · {p.section_name ?? ''} · {p.topic_name ?? ''} · <DateText value={p.plan_date} /></p>
      <p className="mt-2 text-xs">{t('lesson2.printName')}</p>
    </header>
  );
  return (
    <div className="bg-white">
      <style>{PRINT_CSS}</style>
      <div className="no-print mb-3 flex flex-wrap items-center gap-3">
        <Button onClick={() => window.print()} data-testid="print-button">{t('lesson2.print')}</Button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={key} onChange={(e) => setKey(e.target.checked)} /> {t('lesson2.printKey')}</label>
      </div>
      <div id="print-root" className="mx-auto max-w-[190mm] text-black" data-testid="print-root">
        {!list.length && <p>{t('lesson2.material.none')}</p>}
        {list.map((m, k) => (
          <section key={m.kind} className={k ? 'page-break mt-8' : ''}>
            {header}
            <MaterialView m={m.content} answers={false} objectives={objectives} />
            {key && m.content.items.some((i) => i.answer) && (
              <div className="page-break mt-8">
                <h3 className="mb-2 font-semibold">{t('lesson2.answerKey', { title: m.content.title })}</h3>
                <ol className="list-decimal space-y-1 pl-5 text-sm">{m.content.items.map((i, j) => <li key={j}>{i.answer || '—'}</li>)}</ol>
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
