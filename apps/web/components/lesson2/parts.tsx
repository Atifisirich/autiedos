'use client';
/** Building blocks of the lesson planning specialty screens: Bloom meter, quality rubric, material view, forecast line. */
import type { ReactNode } from 'react';
import { useApp } from '@/lib/app';
import { Badge, DateText, cx } from '@/components/ui';

export const BLOOM = ['remember', 'understand', 'apply', 'analyse', 'evaluate', 'create'] as const;
export const MATERIAL_KINDS = ['worksheet', 'quiz', 'exit_ticket', 'rubric', 'homework', 'vocabulary', 'board_layout', 'discussion'] as const;
const BLOOM_COLOR: Record<string, string> = { remember: 'bg-slate-300', understand: 'bg-sky-300', apply: 'bg-teal-400', analyse: 'bg-amber-400', evaluate: 'bg-orange-500', create: 'bg-rose-500' };

export interface BloomBalanceV {
  counts: Record<string, number>;
  total: number;
  higherPct: number;
  lowerPct: number;
  verdict: 'balanced' | 'too_low' | 'too_high' | 'empty';
}

/** Stacked bar of Bloom levels with the higher-order share against the school's target. */
export function BloomMeter({ balance, target, label }: { balance: BloomBalanceV; target: number; label?: ReactNode }) {
  const { t } = useApp();
  const tone = balance.verdict === 'balanced' ? 'green' : balance.verdict === 'empty' ? 'gray' : 'amber';
  return (
    <div data-testid="bloom-meter">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-600">{label ?? t('lesson2.bloom.title')}</span>
        <Badge tone={tone}>{t(`lesson2.bloom.verdict.${balance.verdict}`)}</Badge>
      </div>
      <div className="flex h-4 w-full overflow-hidden rounded bg-slate-100" role="img" aria-label={t('lesson2.bloom.aria', { pct: balance.higherPct, target })}>
        {BLOOM.map((l) => (balance.counts[l] ? <div key={l} className={BLOOM_COLOR[l]} style={{ width: `${(balance.counts[l]! / Math.max(1, balance.total)) * 100}%` }} title={`${t(`bloom.${l}`)}: ${balance.counts[l]}`} /> : null))}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600">
        {BLOOM.map((l) => (
          <span key={l} className="inline-flex items-center gap-1">
            <span className={cx('inline-block h-2 w-2 rounded-sm', BLOOM_COLOR[l])} />
            {t(`bloom.${l}`)} {balance.counts[l] ?? 0}
          </span>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-500">{t('lesson2.bloom.higher', { pct: balance.higherPct, target })}</p>
    </div>
  );
}

const CRITERIA = ['alignment', 'timing', 'differentiation', 'assessment'] as const;

export function QualityBars({ scores, total }: { scores: Record<string, number>; total: number }) {
  const { t } = useApp();
  return (
    <div data-testid="quality-score">
      <div className="mb-2 flex items-baseline gap-2">
        <span className={cx('text-3xl font-semibold', total >= 75 ? 'text-green-700' : total >= 50 ? 'text-amber-700' : 'text-red-700')}>{total}</span>
        <span className="text-xs text-slate-500">{t('lesson2.quality.outOf')}</span>
      </div>
      <ul className="space-y-1">
        {CRITERIA.map((c) => (
          <li key={c} className="flex items-center gap-2 text-sm">
            <span className="w-32 shrink-0 text-slate-600">{t(`lesson2.quality.${c}`)}</span>
            <span className="flex gap-0.5" aria-label={t('lesson2.quality.score', { n: scores[c] ?? 0 })}>
              {[1, 2, 3, 4].map((n) => <span key={n} className={cx('h-3 w-6 rounded-sm', (scores[c] ?? 0) >= n ? 'bg-brand-600' : 'bg-slate-200')} />)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface MaterialV {
  title: string;
  instructions: string;
  minutes: number;
  items: { text: string; answer: string; objective: number; bloom: string; type: string; options: string[]; tier: string; marks: number }[];
  rubric: { criterion: string; objective: number; levels: string[] }[];
  vocabulary: { term: string; meaning: string; example: string }[];
  board: { left: string[]; centre: string[]; right: string[] } | null;
  tags: { competencies: string[]; nep: string[]; command_words: string[]; assessment_objectives: string[]; outcome_codes: string[] };
}

const TIERS = ['support', 'core', 'extension', 'all'] as const;

/** A generated material, laid out for screen and print (answers optional: teacher copy vs student copy). */
export function MaterialView({ m, answers, objectives }: { m: MaterialV; answers: boolean; objectives?: string[] }) {
  const { t } = useApp();
  const tiers = TIERS.filter((tier) => m.items.some((i) => i.tier === tier));
  let n = 0;
  const item = (it: MaterialV['items'][number], k: number) => (
    <li key={k} className="break-inside-avoid py-1">
      <div className="flex flex-wrap items-start gap-2">
        <span className="font-medium">{++n}.</span>
        <span className="flex-1">{it.text}</span>
        {it.marks ? <span className="text-xs text-slate-500">{t('lesson2.material.marks', { n: it.marks })}</span> : null}
      </div>
      {it.options.length > 0 && (
        <ol className="ml-6 mt-1 grid grid-cols-1 gap-1 text-sm sm:grid-cols-2" type="a">
          {it.options.map((o, j) => <li key={j} className="list-[lower-alpha]">{o}</li>)}
        </ol>
      )}
      {it.type !== 'oral' && it.type !== 'mcq' && !answers && <div className="ml-6 mt-1 h-10 border-b border-dashed border-slate-300 print:h-14" />}
      {answers && it.answer && <p className="ml-6 mt-1 text-sm text-green-800">{t('lesson2.material.answer')}: {it.answer}</p>}
      {answers && <p className="ml-6 text-[11px] text-slate-500">{t(`bloom.${it.bloom}`)} · {t('lesson2.material.objective', { n: it.objective + 1 })}{objectives?.[it.objective] ? ` · ${objectives[it.objective]}` : ''}</p>}
    </li>
  );
  return (
    <div className="space-y-3 text-sm" data-testid="material-view">
      <div>
        <h3 className="text-base font-semibold">{m.title}</h3>
        {m.instructions && <p className="text-slate-600">{m.instructions}</p>}
        {m.minutes ? <p className="text-xs text-slate-500">{t('lesson2.material.minutes', { n: m.minutes })}</p> : null}
      </div>
      {tiers.length > 1
        ? tiers.map((tier) => (
            <section key={tier}>
              <h4 className="mb-1 font-semibold">{t(`lesson2.tier.${tier}`)}</h4>
              <ol className="space-y-1">{m.items.filter((i) => i.tier === tier).map(item)}</ol>
            </section>
          ))
        : m.items.length > 0 && <ol className="space-y-1">{m.items.map(item)}</ol>}
      {m.rubric.length > 0 && (
        <div className="overflow-x-auto">
          <table className="min-w-full border text-xs">
            <thead className="bg-slate-50">
              <tr>
                <th className="border p-1 text-left">{t('lesson2.material.criterion')}</th>
                {[1, 2, 3, 4].map((l) => <th key={l} className="border p-1 text-left">{t(`lesson2.rubricLevel.${l}`)}</th>)}
              </tr>
            </thead>
            <tbody>
              {m.rubric.map((r, k) => (
                <tr key={k}>
                  <td className="border p-1 align-top font-medium">{r.criterion}</td>
                  {r.levels.map((d, j) => <td key={j} className="border p-1 align-top">{d}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {m.vocabulary.length > 0 && (
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {m.vocabulary.map((v, k) => (
            <div key={k} className="break-inside-avoid rounded border border-slate-200 p-2">
              <dt className="font-semibold">{v.term}</dt>
              <dd>{v.meaning}</dd>
              {v.example && <dd className="text-xs italic text-slate-500">{v.example}</dd>}
            </div>
          ))}
        </dl>
      )}
      {m.board && (
        <div className="grid grid-cols-3 gap-0 rounded border-2 border-slate-700 bg-slate-800 p-2 text-xs text-slate-50 print:bg-white print:text-black">
          {(['left', 'centre', 'right'] as const).map((col) => (
            <ul key={col} className="space-y-1 border-r border-slate-500 px-2 last:border-r-0">
              {m.board![col].map((x, k) => <li key={k}>{x}</li>)}
            </ul>
          ))}
        </div>
      )}
      <TagLine tags={m.tags} />
    </div>
  );
}

export function TagLine({ tags }: { tags: Partial<MaterialV['tags']> & { learning_objective_codes?: string[]; nep_elements?: string[] } }) {
  const { t } = useApp();
  const groups: [string, string[] | undefined][] = [
    ['outcome_codes', tags.outcome_codes ?? tags.learning_objective_codes],
    ['competencies', tags.competencies],
    ['nep', tags.nep ?? tags.nep_elements],
    ['command_words', tags.command_words],
    ['assessment_objectives', tags.assessment_objectives],
  ];
  const shown = groups.filter(([, v]) => v && v.length);
  if (!shown.length) return null;
  return (
    <div className="flex flex-wrap gap-1 text-[11px]" data-testid="curriculum-tags">
      {shown.map(([k, v]) => v!.map((x) => <Badge key={`${k}:${x}`} tone={k === 'competencies' || k === 'nep' ? 'purple' : k === 'command_words' ? 'blue' : 'gray'}>{t(`lesson2.tag.${k}`)}: {x}</Badge>))}
    </div>
  );
}

export interface ForecastV {
  status: 'on_track' | 'at_risk' | 'critical';
  teachingDaysBehind: number;
  pace: number;
  pctCovered: number;
  projectedFinish: string | null;
  firstSlip: { name: string; exam: string; examDate: string; projectedEnd: string | null } | null;
  chapters: { id: string; name: string; plannedEnd: string | null; projectedEnd: string | null; examBefore: string | null; examBeforeDate: string | null; missesExam: boolean; done: boolean }[];
}

/** "Maths 9A is 9 teaching days behind; at the current pace chapter 6 finishes after the half-yearly exams." */
export function ForecastSentence({ f, section, subject }: { f: ForecastV; section: string; subject: string }) {
  const { t } = useApp();
  const days = f.teachingDaysBehind;
  return (
    <p className="text-sm" data-testid="forecast-sentence">
      {days > 0 ? t('lesson2.forecast.behind', { subject, section, days }) : days < 0 ? t('lesson2.forecast.ahead', { subject, section, days: -days }) : t('lesson2.forecast.onPace', { subject, section })}{' '}
      {f.firstSlip ? t('lesson2.forecast.slip', { chapter: f.firstSlip.name, exam: f.firstSlip.exam }) : t('lesson2.forecast.noSlip')}
    </p>
  );
}

export function StatusPill({ status }: { status: string | null }) {
  const { t } = useApp();
  if (!status) return <Badge>{t('lesson2.status.none')}</Badge>;
  return <Badge tone={status === 'on_track' ? 'green' : status === 'at_risk' ? 'amber' : 'red'}>{t(`coverage.status.${status}`)}</Badge>;
}

export function DateOr({ value }: { value: string | null }) {
  return value ? <DateText value={value} /> : <>—</>;
}
