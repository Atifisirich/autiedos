'use client';
/** Lesson planning policy (settings screen; the AI designer block os.planning_policy writes the same row). */
import { useEffect, useState } from 'react';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { Button, Card, ErrorBox, Field, Grid, Input, Loading, PageHeader, Textarea, useAction } from '@/components/ui';

interface Policy {
  at_risk_days: number;
  critical_days: number;
  exam_buffer_days: number;
  event_periods_lost: number;
  review_sla_hours: number;
  bloom_higher_min: number;
  reflection_low_pct: number;
  reflection_prompts: string[];
  quality_weights: Record<'alignment' | 'timing' | 'differentiation' | 'assessment', number>;
  alert_roles: string[];
}

const NUMS = ['at_risk_days', 'critical_days', 'exam_buffer_days', 'event_periods_lost', 'review_sla_hours', 'bloom_higher_min', 'reflection_low_pct'] as const;
const WEIGHTS = ['alignment', 'timing', 'differentiation', 'assessment'] as const;

export default function PolicyPage() {
  const { t, can } = useApp();
  const p = useApi<Policy>('/planning/policy');
  const [f, setF] = useState<Policy | null>(null);
  const a = useAction();
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (p.data) setF(p.data); }, [p.data]);
  if (!f) return p.error ? <ErrorBox error={p.error} /> : <Loading />;
  const edit = can('lesson_planner', 'configure');
  return (
    <div>
      <PageHeader title={t('lesson2.policy.title')} subtitle={t('lesson2.policy.subtitle')} />
      <Card>
        <div className="space-y-4">
          <Grid cols={3}>
            {NUMS.map((k) => (
              <Field key={k} label={t(`lesson2.policy.${k}`)}>
                <Input type="number" disabled={!edit} value={f[k]} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} />
              </Field>
            ))}
          </Grid>
          <Grid cols={4}>
            {WEIGHTS.map((k) => (
              <Field key={k} label={t('lesson2.policy.weight', { name: t(`lesson2.quality.${k}`) })}>
                <Input type="number" disabled={!edit} value={f.quality_weights[k]} onChange={(e) => setF({ ...f, quality_weights: { ...f.quality_weights, [k]: Number(e.target.value) } })} />
              </Field>
            ))}
          </Grid>
          <Field label={t('lesson2.policy.prompts')} hint={t('plans.onePerLine')}>
            <Textarea disabled={!edit} value={f.reflection_prompts.join('\n')} onChange={(e) => setF({ ...f, reflection_prompts: e.target.value.split('\n').map((x) => x.trimStart()).filter((x, i, all) => x || i === all.length - 1) })} />
          </Field>
          <Field label={t('lesson2.policy.alertRoles')} hint={t('lesson2.policy.alertRolesHint')}>
            <Input disabled={!edit} value={f.alert_roles.join(', ')} onChange={(e) => setF({ ...f, alert_roles: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
          </Field>
          <p className="text-xs text-slate-500">{t('lesson2.policy.designerHint')}</p>
          <ErrorBox error={a.error} />
          {saved && <p className="text-sm text-green-700">{t('lesson2.saved')}</p>}
          {edit && <Button disabled={a.busy} onClick={async () => { setSaved(false); const r = await a.run(() => post<Policy>('/planning/policy', { ...f, reflection_prompts: f.reflection_prompts.filter((x) => x.trim().length >= 3) })); if (r) { setF(r); setSaved(true); } }}>{t('common.save')}</Button>}
        </div>
      </Card>
    </div>
  );
}
