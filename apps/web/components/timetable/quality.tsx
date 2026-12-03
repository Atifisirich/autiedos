'use client';
/** Timetable quality: score badge, component bars with plain-language explanations, trade-off lines, move deltas. */
import { useApp } from '@/lib/app';
import { Badge, cx } from '@/components/ui';

export interface QComponent {
  key: string;
  weight: number;
  score: number;
  issues: number;
  total: number;
  applicable: boolean;
}
export interface QReport {
  total: number;
  components: QComponent[];
}
export interface TradeItem {
  key: string;
  issues: number;
  otherIssues: number;
  delta: number;
}
export interface Tradeoff {
  profile: string;
  vs: string;
  totalDelta: number;
  unplacedDelta: number;
  better: TradeItem[];
  worse: TradeItem[];
}

export const tone = (v: number) => (v >= 85 ? 'green' : v >= 70 ? 'amber' : 'red');

export function QualityScore({ value, label }: { value: number | null | undefined; label?: string }) {
  const { t } = useApp();
  if (value === null || value === undefined) return null;
  return (
    <span className="inline-flex items-center gap-1" data-testid="quality-score">
      <Badge tone={tone(value)}>{t('tto.quality.score', { score: value.toFixed(1) })}</Badge>
      {label && <span className="text-xs text-slate-500">{label}</span>}
    </span>
  );
}

export function QualityBars({ report, limit, explain = true }: { report: QReport | null | undefined; limit?: number; explain?: boolean }) {
  const { t } = useApp();
  if (!report) return null;
  const list = report.components.filter((c) => c.applicable).sort((a, b) => b.weight - a.weight);
  return (
    <ul className="space-y-2">
      {(limit ? list.slice(0, limit) : list).map((c) => (
        <li key={c.key} className="text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-slate-800">{t(`ttq.${c.key}.title`)}</span>
            <span className="tabular-nums text-slate-600">{c.score.toFixed(0)}</span>
          </div>
          <div className="mt-0.5 h-1.5 w-full rounded bg-slate-100" aria-hidden>
            <div className={cx('h-1.5 rounded', c.score >= 85 ? 'bg-green-500' : c.score >= 70 ? 'bg-amber-500' : 'bg-red-500')} style={{ width: `${Math.max(2, c.score)}%` }} />
          </div>
          {explain && <p className="mt-0.5 text-[11px] text-slate-500">{t(`ttq.${c.key}.explain`, { issues: c.issues, total: c.total })}</p>}
        </li>
      ))}
    </ul>
  );
}

/** "Fewer idle periods between lessons: 120 vs 160 in Student-friendly" */
export function TradeoffLines({ tradeoff, max = 3 }: { tradeoff: Tradeoff; max?: number }) {
  const { t } = useApp();
  const other = t(`tto.profile.${tradeoff.vs}`);
  return (
    <ul className="space-y-0.5 text-xs">
      {tradeoff.better.slice(0, max).map((x) => (
        <li key={`b${x.key}`} className="text-green-800">
          {t('tto.tradeoff.better', { what: t(`ttq.${x.key}.unit`), a: x.issues, b: x.otherIssues, other })}
        </li>
      ))}
      {tradeoff.worse.slice(0, max).map((x) => (
        <li key={`w${x.key}`} className="text-red-800">
          {t('tto.tradeoff.worse', { what: t(`ttq.${x.key}.unit`), a: x.issues, b: x.otherIssues, other })}
        </li>
      ))}
      {!tradeoff.better.length && !tradeoff.worse.length && <li className="text-slate-500">{t('tto.tradeoff.same', { other })}</li>}
    </ul>
  );
}

export function DeltaChips({ delta }: { delta: { total: number; components: { key: string; before: number; after: number; issuesBefore: number; issuesAfter: number }[] } | null | undefined }) {
  const { t } = useApp();
  if (!delta) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-testid="quality-delta">
      <Badge tone={delta.total > 0 ? 'green' : delta.total < 0 ? 'red' : 'gray'}>{t('tto.quality.delta', { delta: `${delta.total > 0 ? '+' : ''}${delta.total.toFixed(1)}` })}</Badge>
      {delta.components.slice(0, 3).map((c) => (
        <span key={c.key} className={cx('text-[11px]', c.after >= c.before ? 'text-green-700' : 'text-red-700')}>
          {t('tto.quality.componentChange', { what: t(`ttq.${c.key}.title`), from: c.issuesBefore, to: c.issuesAfter })}
        </span>
      ))}
    </span>
  );
}
