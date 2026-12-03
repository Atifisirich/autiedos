'use client';
/**
 * Teach -> reflect -> adapt: a 20-second class-level reflection after each lesson, made for the phone. Today's periods,
 * then three taps (timing), a tap per exit-ticket question (% correct), optional reteach chips and one line on what
 * worked. Never student names: the server also removes names, phones and e-mails from the notes.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { Badge, Button, Card, ErrorBox, Input, Loading, PageHeader, cx, useAction } from '@/components/ui';

interface Period {
  period_seq: number;
  section_id: string;
  subject_id: string;
  section: string;
  subject: string | null;
  substitution_id: string | null;
  date: string;
  plan_id: string | null;
  plan_status: string | null;
  topic: string | null;
  exit_questions: string[];
  reflected: boolean;
}
interface Signal {
  warmUp: 'reteach' | 'retrieval' | 'none';
  weak: { question: string; pct: number }[];
  reteach: string[];
  avgCorrect: number | null;
}

const PACES = ['as_planned', 'ran_over', 'ran_short'] as const;
const PCTS = [0, 25, 50, 75, 100];

export default function Reflect() {
  const { t } = useApp();
  const today = useApi<{ date: string; periods: Period[]; prompts: string[] }>('/planning/reflect/today');
  const [open, setOpen] = useState<Period | null>(null);
  const [done, setDone] = useState<{ period: Period; signal: Signal } | null>(null);
  if (!today.data) return today.error ? <ErrorBox error={today.error} /> : <Loading />;
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title={t('lesson2.reflect.title')} subtitle={t('lesson2.reflect.subtitle')} />
      {done && (
        <Card className="mb-3">
          <div data-testid="reflect-done" className="text-sm">
            <p className="font-semibold text-green-700">{t('lesson2.reflect.saved', { section: done.period.section })}</p>
            <p className="mt-1">{done.signal.warmUp === 'reteach' ? t('lesson2.reflect.nextReteach', { what: done.signal.weak[0]?.question ?? done.signal.reteach[0] ?? '' }) : done.signal.warmUp === 'retrieval' ? t('lesson2.reflect.nextRetrieval') : ''}</p>
          </div>
        </Card>
      )}
      {open ? (
        <ReflectForm period={open} prompts={today.data.prompts} onCancel={() => setOpen(null)} onDone={(signal) => { setDone({ period: open, signal }); setOpen(null); today.reload(); }} />
      ) : (
        <ul className="space-y-2" data-testid="reflect-periods">
          {!today.data.periods.length && <Card>{t('lesson2.reflect.noPeriods')}</Card>}
          {today.data.periods.map((p) => (
            <li key={`${p.period_seq}:${p.section_id}`}>
              <button className={cx('flex min-h-[56px] w-full items-center gap-3 rounded-lg border bg-white p-3 text-left shadow-sm', p.reflected ? 'border-green-200' : 'border-slate-200')} onClick={() => setOpen(p)}>
                <span className="w-10 shrink-0 text-xs text-slate-500">{t('lesson2.reflect.period', { n: p.period_seq })}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{p.subject} · {p.section}</span>
                  <span className="block truncate text-xs text-slate-500">{p.topic ?? t('lesson2.reflect.noPlan')}</span>
                </span>
                {p.substitution_id && <Badge tone="purple">{t('lesson2.cover.badge')}</Badge>}
                {p.reflected ? <Badge tone="green">{t('lesson2.reflect.done')}</Badge> : <Badge tone="amber">{t('lesson2.reflect.todo')}</Badge>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-center text-xs text-slate-500">{t('lesson2.reflect.privacy')}</p>
      <p className="mt-2 text-center text-sm"><Link href="/os/lesson-plans/pacing" className="text-brand-700 underline">{t('lesson2.pacing.title')}</Link></p>
    </div>
  );
}

function ReflectForm({ period, prompts, onCancel, onDone }: { period: Period; prompts: string[]; onCancel: () => void; onDone: (s: Signal) => void }) {
  const { t } = useApp();
  const a = useAction();
  const questions = period.exit_questions.length ? period.exit_questions : [t('lesson2.reflect.understood')];
  const [pace, setPace] = useState<(typeof PACES)[number] | null>(null);
  const [delta, setDelta] = useState(5);
  const [pcts, setPcts] = useState<(number | null)[]>(questions.map(() => null));
  const [reteach, setReteach] = useState<string[]>([]);
  const [chip, setChip] = useState('');
  const [worked, setWorked] = useState('');
  const save = async () => {
    const exit = period.exit_questions.length ? pcts.map((p, k) => (p == null ? null : { question: k, pct_correct: p })).filter((x): x is { question: number; pct_correct: number } => !!x) : [];
    const r = await a.run(() =>
      post<{ id: string; signal: Signal }>('/planning/reflections', {
        plan_id: period.plan_id,
        section_id: period.section_id,
        subject_id: period.subject_id,
        date: period.date,
        period_seq: period.period_seq,
        pace,
        minutes_delta: pace === 'as_planned' ? 0 : pace === 'ran_over' ? delta : -delta,
        reteach: chip.trim() ? [...reteach, chip.trim()] : reteach,
        exit_results: exit,
        understood_pct: period.exit_questions.length ? null : pcts[0],
        what_worked: worked || null,
        client_id: crypto.randomUUID(),
      }),
    );
    if (r) onDone(r.signal);
  };
  return (
    <Card>
      <form className="space-y-4" data-testid="reflect-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div>
          <p className="font-semibold">{period.subject} · {period.section}</p>
          <p className="text-xs text-slate-500">{period.topic ?? t('lesson2.reflect.noPlan')}</p>
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('lesson2.reflect.howWent')}</legend>
          <div className="grid grid-cols-3 gap-2">
            {PACES.map((p) => (
              <button type="button" key={p} name={`pace-${p}`} aria-pressed={pace === p} onClick={() => setPace(p)} className={cx('min-h-[56px] rounded-lg border px-2 text-sm font-medium', pace === p ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white')}>
                {t(`lesson2.pace.${p}`)}
              </button>
            ))}
          </div>
          {pace && pace !== 'as_planned' && (
            <label className="mt-2 flex items-center gap-2 text-sm">
              {t('lesson2.reflect.byMinutes')}
              <Input type="number" min={1} max={60} value={delta} onChange={(e) => setDelta(Number(e.target.value))} className="w-20" />
            </label>
          )}
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{period.exit_questions.length ? t('lesson2.reflect.exitTicket') : t('lesson2.reflect.understoodQ')}</legend>
          <ul className="space-y-3">
            {questions.map((q, k) => (
              <li key={k}>
                <p className="mb-1 text-sm">{period.exit_questions.length ? `${k + 1}. ${q}` : q}</p>
                <div className="grid grid-cols-5 gap-1" role="group" aria-label={t('lesson2.reflect.pctFor', { n: k + 1 })}>
                  {PCTS.map((v) => (
                    <button type="button" key={v} name={`q${k}-${v}`} aria-pressed={pcts[k] === v} onClick={() => setPcts(pcts.map((x, j) => (j === k ? v : x)))} className={cx('min-h-[44px] rounded border text-sm', pcts[k] === v ? (v < 60 ? 'border-amber-600 bg-amber-500 text-white' : 'border-green-700 bg-green-600 text-white') : 'border-slate-300 bg-white')}>
                      {v}%
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </fieldset>
        <div>
          <p className="mb-1 text-sm font-medium">{t('lesson2.reflect.reteachQ')}</p>
          <div className="mb-2 flex flex-wrap gap-1">
            {reteach.map((r) => <button type="button" key={r} onClick={() => setReteach(reteach.filter((x) => x !== r))} className="rounded-full bg-amber-100 px-3 py-1 text-xs">{r} ×</button>)}
          </div>
          <div className="flex gap-2">
            <Input name="reteach" placeholder={t('lesson2.reflect.reteachHint')} aria-label={t('lesson2.reflect.reteachQ')} value={chip} onChange={(e) => setChip(e.target.value)} />
            <Button type="button" variant="secondary" disabled={!chip.trim() || reteach.length >= 5} onClick={() => { setReteach([...reteach, chip.trim()]); setChip(''); }}>{t('common.add')}</Button>
          </div>
        </div>
        <div>
          <p className="mb-1 text-sm font-medium">{t('lesson2.reflect.workedQ')}</p>
          {prompts.length > 0 && <ul className="mb-1 list-disc pl-5 text-xs text-slate-500">{prompts.map((p) => <li key={p}>{p}</li>)}</ul>}
          <Input name="worked" aria-label={t('lesson2.reflect.workedQ')} value={worked} onChange={(e) => setWorked(e.target.value)} maxLength={300} />
        </div>
        <ErrorBox error={a.error} />
        <div className="flex gap-2">
          <Button type="submit" className="min-h-[48px] flex-1" disabled={!pace || a.busy}>{t('lesson2.reflect.save')}</Button>
          <Button type="button" variant="secondary" className="min-h-[48px]" onClick={onCancel}>{t('common.cancel')}</Button>
        </div>
      </form>
    </Card>
  );
}
