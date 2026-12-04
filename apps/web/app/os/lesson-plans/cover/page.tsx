'use client';
/** My cover periods (substitute-ready): this week and next, with the hand-off state. */
import Link from 'next/link';
import { useApp } from '@/lib/app';
import { useApi } from '@/lib/api';
import { Badge, Card, DateText, ErrorBox, Loading, PageHeader } from '@/components/ui';

export default function MyCovers() {
  const { t } = useApp();
  const list = useApi<{ id: string; date: string; period_seq: number; section: string; subject: string | null; handoff: { delivered: boolean | null; opened_at: string | null } | null }[]>('/planning/cover/mine');
  if (!list.data) return list.error ? <ErrorBox error={list.error} /> : <Loading />;
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title={t('lesson2.cover.mine')} />
      {!list.data.length && <Card>{t('lesson2.cover.none')}</Card>}
      <ul className="space-y-2">
        {list.data.map((c) => (
          <li key={c.id}>
            <Link href={`/os/lesson-plans/cover/${c.id}`} className="flex min-h-[56px] items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <span className="w-24 shrink-0 text-xs text-slate-500"><DateText value={c.date} /></span>
              <span className="flex-1 font-medium">{c.subject} · {c.section} · {t('lesson2.reflect.period', { n: c.period_seq })}</span>
              {c.handoff?.delivered ? <Badge tone="green">{t('lesson2.cover.deliveredShort')}</Badge> : c.handoff?.opened_at ? <Badge tone="blue">{t('lesson2.cover.opened')}</Badge> : <Badge tone="amber">{t('lesson2.cover.new')}</Badge>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
