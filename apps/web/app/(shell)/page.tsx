'use client';
/**
 * Landing after sign-in (decision 35: one web app, three products). Shows the school's branding and only the
 * products the school bought AND this person was given (GET /session). Platform admins without a school get a
 * link to the console.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { LANGUAGES, LANGUAGE_NAMES, type Lang } from '@autoed/shared';
import { SchoolBrand, TOUCH_TARGETS, brandColor, signOut, usePlatformSession, useShellLang } from '@/components/shell';

const ICON: Record<string, string> = { os: '☀', crm: '✉', erp: '▤' };

export default function ProductLanding() {
  const { session, error } = usePlatformSession();
  const { t, lang, setLang } = useShellLang(null, session?.lang ?? null);
  const color = brandColor(session?.org?.branding) ?? '#1d4ed8';
  // AI school designer (decision 57): offered to the school's management and to AutoEd staff; the server decides.
  const [designer, setDesigner] = useState(false);
  useEffect(() => {
    if (!session) return;
    fetch('/api/os/designer/whoami', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((w: { kind?: string } | null) => setDesigner(!!w && w.kind !== 'none'))
      .catch(() => setDesigner(false));
  }, [session]);

  if (!session) {
    return (
      <div role="status" className="p-10 text-center text-sm text-slate-500">
        {error && error !== 401 ? t('shell.error.generic') : t('common.loading')}
      </div>
    );
  }
  const products = session.products;
  return (
    <div className={`mx-auto max-w-4xl px-4 py-6 sm:py-10 ${TOUCH_TARGETS}`}>
      <header className="mb-8 flex flex-wrap items-center gap-3">
        <SchoolBrand session={session} subtitle={t('shell.signedInAs', { name: session.user.name })} />
        <div className="flex-1" />
        <select aria-label={t('settings.language')} value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="min-h-[36px] rounded-md border border-slate-300 bg-white px-2 text-sm">
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_NAMES[l]}
            </option>
          ))}
        </select>
        <Link href="/account/password" className="inline-flex min-h-[36px] items-center rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-100">
          {session.password_set ? t('shell.password.changeLink') : t('shell.password.setLink')}
        </Link>
        <button type="button" onClick={() => void signOut()} className="min-h-[36px] rounded-md px-2 text-sm text-slate-600 hover:bg-slate-100">
          {t('nav.signOut')}
        </button>
      </header>

      <h1 className="text-2xl font-semibold text-slate-800">{t('shell.landing.title')}</h1>
      <p className="mt-1 text-sm text-slate-600">{products.length ? t('shell.landing.subtitle') : t('shell.landing.none')}</p>

      {products.some((p) => p.key === 'os') && (
        <Link
          href="/os/home"
          prefetch={false}
          data-testid="landing-home"
          className="mt-6 flex min-h-[64px] items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-5 py-4 text-brand-900 shadow-sm hover:border-brand-400"
        >
          <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-lg text-white" style={{ backgroundColor: color }}>
            ⌂
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{t('shell.landing.home')}</span>
            <span className="block text-sm text-brand-800">{t('shell.landing.homeBlurb')}</span>
          </span>
          <span aria-hidden>›</span>
        </Link>
      )}

      <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="product-list">
        {products.map((p) => (
          <li key={p.key}>
            <Link
              href={p.home}
              prefetch={false}
              data-product={p.key}
              className="flex h-full min-h-[140px] flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300 hover:shadow"
            >
              <span aria-hidden className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg text-lg text-white" style={{ backgroundColor: color }}>
                {ICON[p.key] ?? '▦'}
              </span>
              <span className="text-lg font-semibold text-slate-800">{t(`shell.product.${p.key}.name`)}</span>
              <span className="mt-1 text-sm text-slate-600">{t(`shell.product.${p.key}.blurb`)}</span>
            </Link>
          </li>
        ))}
      </ul>

      {designer && (
        <p className="mt-8">
          <Link href="/designer" prefetch={false} data-testid="designer-link" className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2 text-sm font-medium text-brand-800 hover:border-brand-400">
            <span aria-hidden>✨</span>
            {t('designer.landing.link')}
          </Link>
        </p>
      )}
      {products.length > 0 && (
        <p className="mt-6 text-sm">
          <Link href="/records" data-testid="landing-records" className="inline-flex min-h-[44px] items-center text-brand-700 underline">
            {t('shell.landing.records')}
          </Link>
        </p>
      )}

      {session.is_platform_admin && (
        <p className="mt-8 text-sm">
          <Link href="/admin" className="text-purple-700 underline">
            {t('shell.landing.console')}
          </Link>
        </p>
      )}
    </div>
  );
}
