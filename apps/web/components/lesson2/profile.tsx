'use client';
/** Class profile editor (numbers only, never names) and the reflection signal the next plan will use. */
import { useEffect, useState } from 'react';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { Badge, Button, ErrorBox, Field, Input, Select, useAction } from '@/components/ui';

export interface ProfileV {
  size: number;
  below: number;
  at: number;
  above: number;
  eal: number;
  sen: number;
  medium: 'en' | 'hi' | 'te';
  notes_language: 'hi' | 'te' | null;
  resources: string[];
}

const COUNTS = ['size', 'below', 'at', 'above', 'eal', 'sen'] as const;

export function ClassProfileEditor({ sectionId, subjectId, onChange }: { sectionId: string; subjectId: string; onChange?: (p: ProfileV) => void }) {
  const { t, can } = useApp();
  const d = useApi<{ profile: ProfileV; saved: boolean; groups: { key: string; size: number; groups: number }[] }>(sectionId ? `/planning/class-profile?section_id=${sectionId}${subjectId ? `&subject_id=${subjectId}` : ''}` : null);
  const sig = useApi<{ signal: { warmUp: string; weak: { question: string; pct: number }[]; reteach: string[]; avgCorrect: number | null; lessons: number } }>(sectionId && subjectId ? `/planning/reflections?section_id=${sectionId}&subject_id=${subjectId}` : null);
  const [p, setP] = useState<ProfileV | null>(null);
  const a = useAction();
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (d.data) {
      setP(d.data.profile);
      onChange?.(d.data.profile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.data]);
  if (!sectionId || !p) return null;
  const set = (patch: Partial<ProfileV>) => {
    const next = { ...p, ...patch };
    setP(next);
    setSaved(false);
    onChange?.(next);
  };
  const s = sig.data?.signal;
  return (
    <div className="space-y-2 rounded border border-slate-200 p-3" data-testid="class-profile">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{t('lesson2.profile.title')}</span>
        {!d.data?.saved && <Badge tone="amber">{t('lesson2.profile.default')}</Badge>}
        <span className="text-xs text-slate-500">{t('lesson2.profile.numbersOnly')}</span>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {COUNTS.map((k) => (
          <Field key={k} label={t(`lesson2.profile.${k}`)}>
            <Input type="number" min={0} value={p[k]} onChange={(e) => set({ [k]: Math.max(0, Number(e.target.value)) } as Partial<ProfileV>)} />
          </Field>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('lesson2.profile.medium')}><Select value={p.medium} onChange={(e) => set({ medium: e.target.value as ProfileV['medium'] })} options={['en', 'hi', 'te'].map((l) => ({ value: l, label: t(`lang.${l}`) }))} /></Field>
        <Field label={t('lesson2.profile.notesLanguage')}><Select value={p.notes_language ?? ''} onChange={(e) => set({ notes_language: (e.target.value || null) as ProfileV['notes_language'] })} options={[{ value: '', label: t('lesson2.profile.noNotes') }, { value: 'hi', label: t('lang.hi') }, { value: 'te', label: t('lang.te') }]} /></Field>
      </div>
      {d.data && <p className="text-xs text-slate-600">{t('lesson2.profile.groups', { support: d.data.groups[0]?.size ?? 0, core: d.data.groups[1]?.size ?? 0, extension: d.data.groups[2]?.size ?? 0 })}</p>}
      {can('lesson_planner', 'create') && (
        <Button size="sm" variant="secondary" type="button" disabled={a.busy} onClick={async () => { const r = await a.run(() => post('/planning/class-profile', { ...p, section_id: sectionId, subject_id: subjectId || null })); if (r) { setSaved(true); d.reload(); } }}>{saved ? t('lesson2.saved') : t('lesson2.profile.save')}</Button>
      )}
      <ErrorBox error={a.error} />
      {s && s.warmUp !== 'none' && (
        <p className="rounded bg-teal-50 p-2 text-xs text-teal-900" data-testid="signal-preview">
          {s.warmUp === 'reteach' ? t('lesson2.reflect.nextReteach', { what: s.weak[0]?.question ?? s.reteach[0] ?? '' }) : t('lesson2.reflect.nextRetrieval')}
          {s.avgCorrect != null ? ` · ${t('lesson2.profile.lastExit', { pct: s.avgCorrect })}` : ''}
        </p>
      )}
    </div>
  );
}
