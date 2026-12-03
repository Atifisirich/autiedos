'use client';
/** Timetable rules: preset, soft-preference weights, hard school rules, substitution ranking and offers, elective blocks / sets. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/lib/app';
import { api, post, useApi } from '@/lib/api';
import { useLookups, opts, sectionLabel } from '@/lib/lookups';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Select, Table, useAction } from '@/components/ui';

const SUB_FACTORS = ['subject', 'free', 'fairness', 'familiarity', 'consecutive', 'travel'];

export function SettingsPanel({ onSaved }: { onSaved?: () => void }) {
  const { t, can } = useApp();
  const s = useApi<any>('/timetable/settings');
  const a = useAction();
  const [form, setForm] = useState<any>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!s.data || form) return;
    const raw = s.data.branch ?? s.data.school ?? {};
    setForm({
      scope: s.data.branch ? 'branch' : 'school',
      preset: s.data.preset,
      weights: { ...s.data.weights },
      rules: {
        core_before: s.data.rules.coreBefore,
        lunch_after: s.data.rules.lunchAfter,
        pe_never_after_lunch: s.data.rules.peNeverAfterLunch,
        max_consecutive: s.data.rules.maxConsecutive,
        travel_periods: s.data.rules.travelPeriods,
        pe_subjects: (raw.rules?.pe_subjects ?? s.data.rules.peSubjects ?? []).join(', '),
        heavy_subjects: (raw.rules?.heavy_subjects ?? s.data.rules.heavySubjects ?? []).join(', '),
        day_patterns: raw.rules?.day_patterns ?? s.data.day_patterns ?? [],
      },
      substitution: { mode: raw.substitution?.mode ?? '', ranking: s.data.substitution.ranking, offer_minutes: s.data.substitution.offerMinutes, auto_escalate: s.data.substitution.autoEscalate, weights: { ...s.data.substitution.weights } },
    });
  }, [s.data, form]);
  if (!form) return null;
  const editable = can('timetable', 'configure');
  const list = (x: string) => x.split(',').map((v) => v.trim()).filter(Boolean);
  const save = async () => {
    const body = {
      scope: form.scope,
      preset: form.preset,
      weights: form.weights,
      rules: { ...form.rules, pe_subjects: list(form.rules.pe_subjects), heavy_subjects: list(form.rules.heavy_subjects), lunch_after: form.rules.lunch_after === '' ? null : Number(form.rules.lunch_after), core_before: Number(form.rules.core_before), max_consecutive: Number(form.rules.max_consecutive), travel_periods: Number(form.rules.travel_periods) },
      substitution: { ...form.substitution, mode: form.substitution.mode || undefined, offer_minutes: Number(form.substitution.offer_minutes) },
    };
    if (await a.run(() => api('PUT', '/timetable/settings', body))) {
      setSaved(true);
      await s.reload();
      onSaved?.();
    }
  };
  const setW = (k: string, v: number) => setForm({ ...form, preset: form.preset === 'custom' ? 'custom' : form.preset, weights: { ...form.weights, [k]: v } });
  const setR = (k: string, v: unknown) => setForm({ ...form, rules: { ...form.rules, [k]: v } });
  const setS = (k: string, v: unknown) => setForm({ ...form, substitution: { ...form.substitution, [k]: v } });
  return (
    <div className="space-y-4" data-testid="tt-settings">
      <Card
        title={t('tto.settings.title')}
        actions={
          <Link href="/designer" className="text-sm text-brand-700 underline">
            {t('tto.settings.askDesigner')}
          </Link>
        }
      >
        <p className="mb-3 text-sm text-slate-600">{t('tto.settings.hint')}</p>
        <div className="flex flex-wrap gap-3">
          <Field label={t('tto.settings.scope')}>
            <Select disabled={!editable} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} options={['school', 'branch'].map((x) => ({ value: x, label: t(`tto.settings.scope.${x}`) }))} className="w-48" />
          </Field>
          <Field label={t('tto.settings.preset')}>
            <Select
              disabled={!editable}
              value={form.preset}
              onChange={(e) => setForm({ ...form, preset: e.target.value, weights: e.target.value === 'custom' ? form.weights : { ...s.data.presets[e.target.value] } })}
              options={['cbse', 'cambridge', 'custom'].map((x) => ({ value: x, label: t(`tto.preset.${x}`) }))}
              className="w-48"
              data-testid="tt-preset"
            />
          </Field>
        </div>
      </Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t('tto.settings.weights')}>
          <ul className="space-y-2">
            {s.data.keys.map((k: string) => (
              <li key={k}>
                <label className="flex items-center justify-between gap-2 text-sm">
                  <span>{t(`ttq.${k}.title`)}</span>
                  <span className="w-6 text-right tabular-nums">{form.weights[k]}</span>
                </label>
                <input type="range" min={0} max={10} step={1} disabled={!editable} value={form.weights[k] ?? 0} onChange={(e) => setW(k, Number(e.target.value))} className="w-full" aria-label={t(`ttq.${k}.title`)} data-testid={`w-${k}`} />
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-4">
          <Card title={t('tto.settings.rules')}>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('tto.settings.lunchAfter')}>
                <Input type="number" min={1} max={12} disabled={!editable} value={form.rules.lunch_after ?? ''} onChange={(e) => setR('lunch_after', e.target.value)} />
              </Field>
              <Field label={t('tto.settings.coreBefore')}>
                <Input type="number" min={1} max={12} disabled={!editable} value={form.rules.core_before} onChange={(e) => setR('core_before', e.target.value)} />
              </Field>
              <Field label={t('tto.settings.maxConsecutive')}>
                <Input type="number" min={1} max={10} disabled={!editable} value={form.rules.max_consecutive} onChange={(e) => setR('max_consecutive', e.target.value)} />
              </Field>
              <Field label={t('tto.settings.travel')}>
                <Input type="number" min={0} max={4} disabled={!editable} value={form.rules.travel_periods} onChange={(e) => setR('travel_periods', e.target.value)} />
              </Field>
            </div>
            <Field label={t('tto.settings.peSubjects')} hint={t('tto.settings.subjectsHint')}>
              <Input disabled={!editable} value={form.rules.pe_subjects} onChange={(e) => setR('pe_subjects', e.target.value)} />
            </Field>
            <Field label={t('tto.settings.heavySubjects')} hint={t('tto.settings.subjectsHint')}>
              <Input disabled={!editable} value={form.rules.heavy_subjects} onChange={(e) => setR('heavy_subjects', e.target.value)} />
            </Field>
            <Checkbox label={t('tto.settings.peNever')} disabled={!editable} checked={!!form.rules.pe_never_after_lunch} onChange={(e) => setR('pe_never_after_lunch', e.target.checked)} data-testid="pe-never" />
          </Card>
          <Card title={t('tto.settings.substitution')}>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('tto.settings.subMode')}>
                <Select disabled={!editable} value={form.substitution.mode} onChange={(e) => setS('mode', e.target.value)} placeholder={t('tto.settings.subMode.default')} options={['confirm', 'auto', 'offer'].map((x) => ({ value: x, label: t(`tto.settings.subMode.${x}`) }))} />
              </Field>
              <Field label={t('tto.settings.ranking')}>
                <Select disabled={!editable} value={form.substitution.ranking} onChange={(e) => setS('ranking', e.target.value)} options={['weighted', 'priority'].map((x) => ({ value: x, label: t(`tto.settings.ranking.${x}`) }))} />
              </Field>
              <Field label={t('tto.settings.offerMinutes')}>
                <Input type="number" min={2} max={240} disabled={!editable} value={form.substitution.offer_minutes} onChange={(e) => setS('offer_minutes', e.target.value)} />
              </Field>
            </div>
            <Checkbox label={t('tto.settings.autoEscalate')} disabled={!editable} checked={!!form.substitution.auto_escalate} onChange={(e) => setS('auto_escalate', e.target.checked)} />
            <ul className="mt-2 space-y-1">
              {SUB_FACTORS.map((k) => (
                <li key={k} className="flex items-center gap-2 text-sm">
                  <span className="w-40">{t(`tto.factor.${k}`)}</span>
                  <input type="range" min={0} max={10} disabled={!editable} value={form.substitution.weights[k] ?? 0} onChange={(e) => setS('weights', { ...form.substitution.weights, [k]: Number(e.target.value) })} className="flex-1" aria-label={t(`tto.factor.${k}`)} />
                  <span className="w-6 text-right tabular-nums">{form.substitution.weights[k]}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      {editable && (
        <div className="flex items-center gap-3">
          <Button disabled={a.busy} onClick={save} data-testid="tt-settings-save">
            {t('common.save')}
          </Button>
          {saved && <Badge tone="green">{t('tto.settings.saved')}</Badge>}
          <ErrorBox error={a.error} />
        </div>
      )}
      <BlocksCard />
    </div>
  );
}

function BlocksCard() {
  const { t, can } = useApp();
  const lk = useLookups();
  const blocks = useApi<any[]>('/timetable/blocks');
  const a = useAction();
  const empty = { key: '', name: '', kind: 'set', section_ids: [] as string[], periods_per_week: 5, double_periods: 0, lessons: [{ subject_id: '', teacher: '', room_type: '' }] };
  const [b, setB] = useState<any>(null);
  const editable = can('timetable', 'configure');
  const save = async () => {
    const body = { ...b, periods_per_week: Number(b.periods_per_week), double_periods: Number(b.double_periods), lessons: b.lessons.filter((l: any) => l.subject_id && l.teacher).map((l: any) => ({ ...l, room_type: l.room_type || null })) };
    if (await a.run(() => post('/timetable/blocks', body))) {
      setB(null);
      blocks.reload();
    }
  };
  return (
    <Card title={t('tto.blocks.title')} actions={editable && !b && <Button size="sm" variant="secondary" onClick={() => setB(empty)}>{t('tto.blocks.add')}</Button>}>
      <p className="mb-2 text-sm text-slate-600">{t('tto.blocks.hint')}</p>
      <Table
        rows={blocks.data}
        empty={t('tto.blocks.none')}
        columns={[
          { key: 'name', header: t('common.name') },
          { key: 'kind', header: t('tto.blocks.kind'), render: (r) => t(`tto.blocks.kind.${r.kind}`) },
          { key: 'section_ids', header: t('tto.blocks.sections'), render: (r) => (r.section_ids as string[]).map((id) => lk?.sections.find((s) => s.id === id)).filter(Boolean).map((s) => sectionLabel(lk, s!)).join(', ') },
          { key: 'periods_per_week', header: t('timetable.periodsWeek') },
          { key: 'lessons', header: t('tto.blocks.lessons'), render: (r) => (r.lessons as unknown[]).length },
          { key: 'act', header: '', render: (r) => editable && <Button size="sm" variant="ghost" onClick={() => setB({ ...r, lessons: r.lessons.map((l: any) => ({ ...l, room_type: l.room_type ?? '' })) })}>{t('common.edit')}</Button> },
        ]}
      />
      {b && (
        <div className="mt-3 space-y-2 rounded border p-3">
          <div className="flex flex-wrap gap-2">
            <Field label={t('tto.blocks.key')}>
              <Input value={b.key} onChange={(e) => setB({ ...b, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} className="w-40" />
            </Field>
            <Field label={t('common.name')}>
              <Input value={b.name} onChange={(e) => setB({ ...b, name: e.target.value })} className="w-56" />
            </Field>
            <Field label={t('tto.blocks.kind')}>
              <Select value={b.kind} onChange={(e) => setB({ ...b, kind: e.target.value })} options={['set', 'elective'].map((x) => ({ value: x, label: t(`tto.blocks.kind.${x}`) }))} />
            </Field>
            <Field label={t('timetable.periodsWeek')}>
              <Input type="number" min={1} max={20} value={b.periods_per_week} onChange={(e) => setB({ ...b, periods_per_week: e.target.value })} className="w-20" />
            </Field>
          </div>
          <Field label={t('tto.blocks.sections')}>
            <div className="flex flex-wrap gap-2">
              {(lk?.sections ?? []).map((s) => (
                <Checkbox key={s.id} label={sectionLabel(lk, s)} checked={b.section_ids.includes(s.id)} onChange={(e) => setB({ ...b, section_ids: e.target.checked ? [...b.section_ids, s.id] : b.section_ids.filter((x: string) => x !== s.id) })} />
              ))}
            </div>
          </Field>
          {b.lessons.map((l: any, i: number) => (
            <div key={i} className="flex flex-wrap gap-2">
              <Select aria-label={t('common.subject')} value={l.subject_id} onChange={(e) => setB({ ...b, lessons: b.lessons.map((x: any, j: number) => (j === i ? { ...x, subject_id: e.target.value } : x)) })} placeholder={t('common.subject')} options={opts(lk?.subjects, (x) => x.name)} className="w-48" />
              <Select aria-label={t('common.person')} value={l.teacher} onChange={(e) => setB({ ...b, lessons: b.lessons.map((x: any, j: number) => (j === i ? { ...x, teacher: e.target.value } : x)) })} placeholder={t('common.person')} options={opts(lk?.staff.filter((s) => s.is_teaching), (x) => x.full_name)} className="w-48" />
              <Input aria-label={t('tto.blocks.roomType')} placeholder={t('tto.blocks.roomType')} value={l.room_type} onChange={(e) => setB({ ...b, lessons: b.lessons.map((x: any, j: number) => (j === i ? { ...x, room_type: e.target.value } : x)) })} className="w-36" />
            </div>
          ))}
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setB({ ...b, lessons: [...b.lessons, { subject_id: '', teacher: '', room_type: '' }] })}>
              {t('tto.blocks.addLesson')}
            </Button>
            <Button size="sm" disabled={a.busy || !b.key || !b.name || !b.section_ids.length} onClick={save}>
              {t('common.save')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setB(null)}>
              {t('common.cancel')}
            </Button>
          </div>
          <ErrorBox error={a.error} />
        </div>
      )}
    </Card>
  );
}
