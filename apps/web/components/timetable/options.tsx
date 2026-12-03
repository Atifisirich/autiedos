'use client';
/** Three scored timetable options (balanced / teacher-friendly / student-friendly) with trade-offs in words. */
import { useEffect, useState } from 'react';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { Badge, Button, Card, ErrorBox, Field, Input, Select, StatusBadge, useAction } from '@/components/ui';
import { QualityBars, QualityScore, TradeoffLines, type QReport, type Tradeoff } from './quality';

interface Option {
  version_id: string;
  profile: string;
  name: string;
  status: string;
  quality: QReport | null;
  tradeoffs: Tradeoff[];
  unplaced_periods: number;
  recommended: boolean;
  chosen: boolean;
}

export function OptionsPanel({ versions, onOpen }: { versions: { id: string; name: string; status: string }[]; onOpen: (versionId: string) => void }) {
  const { t, can } = useApp();
  const opts = useApi<{ option_group: string | null; options: Option[]; recommended: string | null }>('/timetable/options');
  const a = useAction();
  const [name, setName] = useState('');
  const [keep, setKeep] = useState('');
  const generating = (opts.data?.options ?? []).some((o) => o.status === 'generating');
  useEffect(() => {
    if (!generating) return;
    const h = setInterval(() => void opts.reload(), 2000);
    return () => clearInterval(h);
  }, [generating, opts]);
  const options = opts.data?.options ?? [];
  return (
    <div className="space-y-4">
      {can('timetable', 'create') && (
        <Card title={t('tto.options.generateTitle')}>
          <p className="mb-3 text-sm text-slate-600">{t('tto.options.generateHint')}</p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('timetable.newName')}>
              <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="options-name" />
            </Field>
            <Field label={t('tto.options.keepLocks')}>
              <Select value={keep} onChange={(e) => setKeep(e.target.value)} placeholder={t('tto.options.noLocks')} options={versions.map((v) => ({ value: v.id, label: `${v.name} (${t(`status.${v.status}`)})` }))} className="w-64" />
            </Field>
            <Button disabled={!name || a.busy || generating} onClick={async () => (await a.run(() => post('/timetable/options', { name, keep_locked_from_version_id: keep || null }))) && (setName(''), opts.reload())} data-testid="options-generate">
              {t('tto.options.generate')}
            </Button>
          </div>
          <ErrorBox error={a.error} />
        </Card>
      )}
      {generating && <p className="text-sm text-slate-600" role="status">{t('tto.options.working')}</p>}
      {!options.length && !opts.loading && <p className="text-sm text-slate-500">{t('tto.options.none')}</p>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3" data-testid="option-cards">
        {options.map((o) => (
          <Card
            key={o.version_id}
            className={o.chosen ? 'ring-2 ring-brand-500' : ''}
            title={
              <span className="flex flex-wrap items-center gap-2">
                {t(`tto.profile.${o.profile}`)}
                {o.recommended && <Badge tone="green">{t('tto.options.recommended')}</Badge>}
                {o.chosen && <Badge tone="blue">{t('tto.options.chosen')}</Badge>}
              </span>
            }
          >
            <div data-testid={`option-${o.profile}`}>
              <p className="mb-2 text-xs text-slate-500">{t(`tto.profile.${o.profile}.about`)}</p>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {o.status === 'generating' ? <StatusBadge status="generating" /> : <QualityScore value={o.quality?.total} />}
                {o.status !== 'generating' && (o.unplaced_periods ? <Badge tone="amber">{t('timetable.unplaced', { n: o.unplaced_periods })}</Badge> : <Badge tone="green">{t('tto.options.allPlaced')}</Badge>)}
              </div>
              {o.quality && <QualityBars report={o.quality} limit={4} explain={false} />}
              {(o.tradeoffs ?? []).length > 0 && (
                <div className="mt-3 space-y-2 border-t pt-2">
                  <p className="text-xs font-semibold text-slate-700">{t('tto.options.tradeoffs')}</p>
                  {o.tradeoffs.map((tr) => (
                    <div key={tr.vs}>
                      <p className="text-[11px] text-slate-500">{t('tto.tradeoff.vs', { other: t(`tto.profile.${tr.vs}`), delta: `${tr.totalDelta > 0 ? '+' : ''}${tr.totalDelta}` })}</p>
                      <TradeoffLines tradeoff={tr} max={2} />
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" disabled={o.status === 'generating'} onClick={() => onOpen(o.version_id)}>
                  {t('common.open')}
                </Button>
                {can('timetable', 'edit') && !o.chosen && (
                  <Button size="sm" disabled={o.status === 'generating' || a.busy} onClick={async () => (await a.run(() => post(`/timetable/options/${o.version_id}/choose`, {}))) && (await opts.reload(), onOpen(o.version_id))} data-testid={`choose-${o.profile}`}>
                    {t('tto.options.choose')}
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
      {options.some((o) => o.quality) && (
        <Card title={t('tto.options.explainTitle')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {options.map((o) => (
              <div key={o.version_id}>
                <p className="mb-1 text-sm font-medium">{t(`tto.profile.${o.profile}`)}</p>
                <QualityBars report={o.quality} />
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
