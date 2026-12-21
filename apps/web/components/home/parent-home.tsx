'use client';
/**
 * Parent web view (docs/role-homes.md): one screen with the child, fees, attendance and circulars, phone first.
 * The parent and student portal belongs to the ERP (decision 30), so this reads the same data the same way:
 * the portal session (Supabase Auth, `PortalProvider`) and the shared portal loaders (`@autoed/shared/erp-portal`)
 * through the Data API as the parent, so row-level security shows only their own children. Every card links to the
 * full portal screen. Strings are OS catalogue keys (en / hi / te).
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { LANGUAGES, LANGUAGE_NAMES, isLang, makeT, type Lang } from '@autoed/shared';
import { addDays, attendanceSummary, childName, feeSummary, istToday, loadCirculars, loadDirectory, loadFees, loadMarks, type Child } from '@autoed/shared/erp-portal';
import { usePortal } from '@/lib/erp-portal/session';
import { cx } from '@/components/ui';

type T = ReturnType<typeof makeT>;
const inr = (n: number, lang: string) => new Intl.NumberFormat(lang === 'en' ? 'en-IN' : `${lang}-IN`, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);
const day = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === 'en' ? 'en-IN' : lang, { day: 'numeric', month: 'short' }).format(new Date(`${iso.slice(0, 10)}T00:00:00`));

function useLang(): [Lang, (l: Lang) => void] {
  const [lang, setLang] = useState<Lang>('en');
  useEffect(() => {
    try {
      const l = localStorage.getItem('os_lang');
      if (isLang(l)) setLang(l);
    } catch {
      /* storage blocked: English */
    }
  }, []);
  return [
    lang,
    (l: Lang) => {
      setLang(l);
      try {
        localStorage.setItem('os_lang', l);
      } catch {
        /* not remembered */
      }
    },
  ];
}

export function ParentHome() {
  const p = usePortal();
  const [lang, setLang] = useLang();
  const t = useMemo(() => makeT(lang), [lang]);
  const shell = (body: React.ReactNode) => (
    <div className="mx-auto max-w-3xl px-4 py-5 sm:py-8" data-testid="parent-home">
      <header className="mb-5 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium uppercase tracking-wide text-slate-500">{p.org?.name ?? ''}</div>
          <h1 className="text-xl font-semibold text-slate-800">{p.member?.display_name ? t('home.greeting', { name: p.member.display_name.split(' ')[0] ?? '' }) : t('home.parent.title')}</h1>
        </div>
        <select aria-label={t('settings.language')} value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="min-h-[44px] rounded-md border border-slate-300 bg-white px-2 text-sm">
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_NAMES[l]}
            </option>
          ))}
        </select>
      </header>
      {body}
    </div>
  );
  if (p.status === 'loading') return shell(<p className="text-sm text-slate-500">{t('common.loading')}</p>);
  if (p.status === 'signedout' || p.status === 'misconfigured' || p.status === 'nomember')
    return shell(
      <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700" data-testid="parent-signin">
        <p>{p.status === 'nomember' ? t('home.parent.noMember') : t('home.parent.signIn')}</p>
        {p.status !== 'misconfigured' && (
          <Link href="/erp/signin" className="mt-3 inline-flex min-h-[44px] items-center rounded-md bg-brand-600 px-4 font-medium text-white">
            {t('home.parent.signInLink')}
          </Link>
        )}
      </div>,
    );
  if (p.role !== 'parent')
    return shell(
      <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
        {t('home.parent.notParent')}{' '}
        <Link className="text-brand-700 underline" href="/erp/signin">
          {t('home.parent.signInLink')}
        </Link>
      </p>,
    );
  return shell(
    <>
      {p.children.length > 1 && (
        <div role="tablist" aria-label={t('home.parent.children')} className="mb-4 flex gap-2 overflow-x-auto">
          {p.children.map((c) => (
            <button key={c.id} role="tab" aria-selected={p.child?.id === c.id} onClick={() => p.setChildId(c.id)} className={cx('min-h-[44px] shrink-0 rounded-full border px-4 text-sm', p.child?.id === c.id ? 'border-brand-600 bg-brand-50 font-medium text-brand-800' : 'border-slate-300 bg-white text-slate-700')}>
              {childName(c)}
            </button>
          ))}
        </div>
      )}
      {p.child ? <ChildCards key={p.child.id} child={p.child} t={t} lang={lang} /> : <p className="text-sm text-slate-500">{t('home.parent.noChild')}</p>}
    </>,
  );
}

interface Loaded {
  section: string | null;
  fees: ReturnType<typeof feeSummary>;
  marks: { date: string; status: string }[];
  circulars: { id: string; title: string; created_at: string; read_at: string | null; status: string; requires_ack: boolean; ack_at: string | null }[];
}

function ChildCards({ child, t, lang }: { child: Child; t: T; lang: Lang }) {
  const { sb, userId } = usePortal();
  const [d, setD] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const today = istToday();
  useEffect(() => {
    if (!sb || !userId) return;
    let alive = true;
    Promise.all([loadDirectory(sb, child.id).catch(() => null), loadFees(sb, child.id), loadMarks(sb, child.id, addDays(today, -30)), loadCirculars(sb, userId)])
      .then(([dir, fees, marks, circulars]) => alive && setD({ section: dir?.section ?? null, fees: feeSummary(fees.demands, today), marks, circulars }))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [sb, userId, child.id, today]);
  if (failed) return <p className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{t('home.parent.loadFailed')}</p>;
  if (!d) return <p className="text-sm text-slate-500">{t('common.loading')}</p>;
  const att = attendanceSummary(d.marks);
  const todayMark = d.marks.find((m) => m.date === today);
  const unread = d.circulars.filter((c) => !c.read_at && c.status !== 'read').length;
  const tone = (s: string | undefined) => (s === 'absent' ? 'bg-red-500' : s === 'late' || s === 'half_day' ? 'bg-amber-500' : s === 'on_leave' ? 'bg-sky-400' : s ? 'bg-green-500' : 'bg-slate-200');
  const last = d.marks.slice(0, 10).reverse();
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <Box title={t('home.parent.child')} href="/erp/parent/more" t={t} testid="parent-card-child">
        <div className="flex items-center gap-3">
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-100 text-lg font-semibold text-brand-800">
            {childName(child).slice(0, 1)}
          </span>
          <div className="min-w-0">
            <div className="truncate text-lg font-semibold text-slate-800">{childName(child)}</div>
            <div className="text-sm text-slate-500">{d.section ?? '—'}</div>
          </div>
        </div>
        <p className="mt-3 text-sm">
          <span className="text-slate-500">{t('home.parent.today')} </span>
          <span className={cx('font-medium', todayMark?.status === 'absent' ? 'text-red-700' : 'text-slate-800')}>{todayMark ? t(`home.parent.att.${todayMark.status}`) : t('home.parent.att.not_marked')}</span>
        </p>
      </Box>
      <Box title={t('home.parent.fees')} href="/erp/parent/fees" t={t} testid="parent-card-fees">
        <div className={cx('text-2xl font-semibold tabular-nums', d.fees.overdue > 0 ? 'text-red-700' : 'text-slate-900')}>{inr(d.fees.due, lang)}</div>
        <p className="text-sm text-slate-500">{d.fees.due > 0 ? t('home.parent.feesDue', { n: d.fees.openCount }) : t('home.parent.feesClear')}</p>
        {d.fees.overdue > 0 && <p className="mt-1 text-sm font-medium text-red-700">{t('home.parent.overdue', { amount: inr(d.fees.overdue, lang) })}</p>}
        {d.fees.nextDue && <p className="mt-1 text-sm text-slate-600">{t('home.parent.nextDue', { date: day(d.fees.nextDue, lang) })}</p>}
      </Box>
      <Box title={t('home.parent.attendance')} href="/erp/parent/attendance" t={t} testid="parent-card-attendance">
        <div className="text-2xl font-semibold tabular-nums text-slate-900">{att.percent === null ? '—' : `${att.percent}%`}</div>
        <p className="text-sm text-slate-500">{t('home.parent.attSummary', { absent: att.absent, late: att.late, days: att.total })}</p>
        <ol className="mt-3 flex gap-1" aria-label={t('home.parent.lastDays')}>
          {last.map((m) => (
            <li key={m.date} title={`${day(m.date, lang)}: ${t(`home.parent.att.${m.status}`)}`} className="flex flex-1 flex-col items-center gap-1">
              <span className={cx('h-6 w-full rounded', tone(m.status))} />
              <span className="text-[10px] text-slate-500">{m.date.slice(8)}</span>
            </li>
          ))}
        </ol>
      </Box>
      <Box title={t('home.parent.circulars')} href="/erp/parent/messages" t={t} testid="parent-card-circulars" badge={unread ? t('home.parent.unread', { n: unread }) : undefined}>
        {d.circulars.length === 0 ? (
          <p className="text-sm text-slate-500">{t('home.parent.noCirculars')}</p>
        ) : (
          <ul className="-mx-4 divide-y divide-slate-100">
            {d.circulars.slice(0, 4).map((c) => (
              <li key={c.id}>
                <Link href="/erp/parent/messages" className="flex min-h-[44px] items-center gap-2 px-4 py-2 text-sm hover:bg-slate-50">
                  {!c.read_at && c.status !== 'read' && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-brand-600" />}
                  <span className={cx('min-w-0 flex-1 truncate', !c.read_at && 'font-medium')}>{c.title}</span>
                  {c.requires_ack && !c.ack_at && <span className="shrink-0 rounded bg-amber-100 px-1.5 text-xs text-amber-800">{t('home.parent.ack')}</span>}
                  <span className="shrink-0 text-xs text-slate-500">{day(c.created_at, lang)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Box>
    </div>
  );
}

function Box({ title, href, t, children, testid, badge }: { title: string; href: string; t: T; children: React.ReactNode; testid: string; badge?: string }) {
  return (
    <article className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-sm" data-testid={testid}>
      <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <h2 className="flex-1 text-sm font-semibold text-slate-800">{title}</h2>
        {badge && <span className="rounded-full bg-brand-600 px-2 text-xs text-white">{badge}</span>}
      </header>
      <div className="flex-1 p-4">{children}</div>
      <footer className="border-t border-slate-100 px-4">
        <Link href={href} className="flex min-h-[44px] items-center justify-between text-sm font-medium text-brand-700">
          <span>{t('home.openFull')}</span>
          <span aria-hidden>›</span>
        </Link>
      </footer>
    </article>
  );
}
