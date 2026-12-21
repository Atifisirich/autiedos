'use client';
/**
 * Role-based home (docs/role-homes.md). The cards come from GET /api/os/home (role + product + module + permission,
 * decided by `homeLayout` in @autoed/shared); ERP and CRM cards read their own servers (/api/home/erp, /api/crm/reports)
 * only when the card is listed, so a school without that product never calls them. Every number opens its drill-down
 * list in one tap (the dashboard metric behind it) and every card links to the full screen.
 * Phone first: one column at 390px, two from md, three from xl.
 */
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { funnel, type HomeCard, type HomePersona } from '@autoed/shared';
import { useApp } from '@/lib/app';
import { get, useApi } from '@/lib/api';
import { loadPrefs } from '@/lib/crm/api';
import { AutoTable } from '@/components/auto-table';
import { Badge, ErrorBox, Loading, Modal, PageHeader, StatusBadge, cx, useAction } from '@/components/ui';

type Row = Record<string, any>;
export interface HomeData {
  date: string;
  branch_id: string;
  personas: HomePersona[];
  cards: HomeCard[];
  data: Record<string, any>;
}

const MANAGEMENT: HomeCard[] = ['attendance_by_branch', 'substitutions_today', 'approvals', 'plan_alerts', 'fees_due', 'admissions'];
const TEACHING: HomeCard[] = ['my_periods', 'my_substitutions', 'plan_of_day', 'reflections', 'marks_to_enter'];
const ACADEMIC: HomeCard[] = ['plan_reviews', 'pacing_by_subject'];

/** Fetch JSON from another product's route (same-origin cookie); null path = not asked. */
/** The year and branch picked in the CRM header, sent the way the CRM screens send them, so the card and /crm/reports agree. */
type CrmHeaders = { [name: string]: string };
function crmHeaders(): CrmHeaders {
  const p = loadPrefs();
  return { ...(p.year ? { 'x-crm-year': p.year } : {}), ...(p.branch ? { 'x-crm-branch': p.branch } : {}) };
}

function useJson<T>(path: string | null, headers?: () => CrmHeaders) {
  const [state, setState] = useState<{ data: T | null; status: number | null }>({ data: null, status: null });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    fetch(path, { credentials: 'same-origin', headers: headers?.() })
      .then(async (r) => alive && setState({ data: r.ok ? ((await r.json().catch(() => null)) as T) : null, status: r.status }))
      .catch(() => alive && setState({ data: null, status: 0 }));
    return () => {
      alive = false;
    };
  }, [path, headers]);
  return state;
}

export function RoleHome() {
  const { t, me, lang } = useApp();
  const h = useApi<HomeData>('/home');
  const [drill, setDrill] = useState<{ key: string; rows: Row[] } | null>(null);
  const a = useAction();
  const cards = h.data?.cards ?? [];
  const erpCards = cards.filter((c) => c === 'fees_due' || c === 'marks_to_enter');
  const erp = useJson<Row>(erpCards.length ? `/api/home/erp?cards=${erpCards.join(',')}` : null);
  const crm = useJson<{ kpis: Row; year?: string }>(cards.includes('admissions') ? '/api/crm/reports' : null, crmHeaders);
  if (!h.data) return h.error ? <ErrorBox error={h.error} /> : <Loading />;

  const d = h.data;
  const open = async (key: string, branch?: string) => {
    const r = await a.run(() => get<{ key: string; rows: Row[] }>(`/dashboard/drill/${key}${branch ? `?branch_id=${branch}` : ''}`));
    if (r) setDrill(r);
  };
  const ctx: CardCtx = { d, t, lang, open, erp, crm };
  const section = (key: string, list: HomeCard[]) => {
    const shown = list.filter((c) => cards.includes(c));
    if (!shown.length) return null;
    return (
      <section key={key} aria-labelledby={`home-${key}`} className="mb-6" data-testid={`home-section-${key}`}>
        <h2 id={`home-${key}`} className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
          {t(`home.section.${key}`)}
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{shown.map((c) => <CardFor key={c} card={c} ctx={ctx} />)}</div>
      </section>
    );
  };
  const first = me?.staff.full_name.split(' ')[0] ?? '';
  return (
    <div data-testid="role-home" data-personas={d.personas.join(' ')}>
      <PageHeader
        title={t('home.greeting', { name: first })}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span>{new Intl.DateTimeFormat(lang === 'en' ? 'en-IN' : lang, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${d.date}T00:00:00`))}</span>
            {d.personas.map((p) => (
              <Badge key={p} tone="blue">
                {t(`home.persona.${p}`)}
              </Badge>
            ))}
          </span>
        }
        actions={
          <Link href="/os" className="inline-flex min-h-[44px] items-center rounded-md border border-slate-300 bg-white px-4 text-sm md:min-h-[40px]">
            {t('nav.myDay')}
          </Link>
        }
      />
      {!cards.length && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">{t('home.empty')}</p>}
      {section('school', MANAGEMENT)}
      {section('academic', ACADEMIC)}
      {section('teaching', TEACHING)}
      <ErrorBox error={a.error} />
      <Modal open={!!drill} onClose={() => setDrill(null)} title={drill ? t(`metric.${drill.key}`) : ''} wide>
        <AutoTable rows={drill?.rows} />
      </Modal>
    </div>
  );
}

interface CardCtx {
  d: HomeData;
  t: ReturnType<typeof useApp>['t'];
  lang: string;
  open: (key: string, branch?: string) => void;
  erp: { data: Row | null; status: number | null };
  crm: { data: { kpis: Row; year?: string } | null; status: number | null };
}

// ---------------------------------------------------------------- building blocks
function HomeCardBox({ card, title, href, children, badge }: { card: HomeCard; title: ReactNode; href?: string; children: ReactNode; badge?: ReactNode }) {
  const { t } = useApp();
  return (
    <article className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-sm" data-testid={`home-card-${card}`}>
      <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <h3 className="flex-1 text-sm font-semibold text-slate-800">{title}</h3>
        {badge}
      </header>
      <div className="flex-1 p-4">{children}</div>
      {href && (
        <footer className="border-t border-slate-100 px-4">
          <Link href={href} className="flex min-h-[44px] items-center justify-between text-sm font-medium text-brand-700 md:min-h-[40px]">
            <span>{t('home.openFull')}</span>
            <span aria-hidden>›</span>
          </Link>
        </footer>
      )}
    </article>
  );
}

/** A number that opens its drill-down list (the same rows it counts). */
function Num({ label, value, onOpen, tone, testid }: { label: ReactNode; value: number | string | null; onOpen?: () => void; tone?: 'red' | 'amber' | 'green'; testid?: string }) {
  const body = (
    <>
      <span className={cx('block text-2xl font-semibold tabular-nums', tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : tone === 'green' ? 'text-green-700' : 'text-slate-900')}>{value ?? '—'}</span>
      <span className="block text-xs text-slate-500">{label}</span>
    </>
  );
  const cls = 'min-h-[44px] min-w-0 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-left';
  return onOpen && value !== null ? (
    <button type="button" onClick={onOpen} className={cx(cls, 'hover:border-brand-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500')} data-testid={testid}>
      {body}
    </button>
  ) : (
    <div className={cls} data-testid={testid}>
      {body}
    </div>
  );
}

function Bar({ value, total, tone = 'brand' }: { value: number; total: number; tone?: 'brand' | 'red' | 'amber' }) {
  const pct = total ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
      <div className={cx('h-full rounded-full', tone === 'red' ? 'bg-red-500' : tone === 'amber' ? 'bg-amber-500' : 'bg-brand-600')} style={{ width: `${pct}%` }} />
    </div>
  );
}

function Rows({ rows, render, empty }: { rows: Row[]; render: (r: Row, i: number) => ReactNode; empty: ReactNode }) {
  if (!rows.length) return <p className="text-sm text-slate-500">{empty}</p>;
  return <ul className="-mx-4 divide-y divide-slate-100">{rows.map((r, i) => <li key={r.id ?? i}>{render(r, i)}</li>)}</ul>;
}

const rowCls = 'flex min-h-[44px] items-center gap-2 px-4 py-2 text-sm';
const inr = (n: number, lang: string) => new Intl.NumberFormat(lang === 'en' ? 'en-IN' : `${lang}-IN`, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);

// ---------------------------------------------------------------- the cards
function CardFor({ card, ctx }: { card: HomeCard; ctx: CardCtx }) {
  const { d, t, open, erp, crm, lang } = ctx;
  const x = d.data[card];
  switch (card) {
    case 'attendance_by_branch': {
      const rows = (x ?? []) as Row[];
      return (
        <HomeCardBox card={card} title={t('home.card.attendance_by_branch')} href="/os/student-attendance">
          <Rows
            rows={rows}
            empty={t('common.nothingHere')}
            render={(b) => (
              <div className="space-y-2 px-4 py-3">
                <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
                  <span className="flex-1 truncate">{b.branch}</span>
                  {b.branch_id === d.branch_id && <Badge>{t('home.thisBranch')}</Badge>}
                </div>
                {b.staff_total !== null && (
                  <div>
                    <div className="mb-1 flex justify-between text-xs text-slate-600">
                      <span>{t('home.staffPresent', { n: b.staff_present, total: b.staff_total })}</span>
                    </div>
                    <Bar value={b.staff_present ?? 0} total={b.staff_total} />
                  </div>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <Num label={t('metric.staff_absent')} value={b.staff_absent} tone={b.staff_absent ? 'amber' : undefined} onOpen={() => open('staff_absent', b.branch_id)} testid="home-num-staff_absent" />
                  <Num label={t('metric.students_absent')} value={b.students_absent} tone={b.students_absent ? 'amber' : undefined} onOpen={() => open('students_absent', b.branch_id)} testid="home-num-students_absent" />
                  <Num label={t('metric.sections_unmarked')} value={b.sections_unmarked} tone={b.sections_unmarked ? 'red' : 'green'} onOpen={() => open('sections_unmarked', b.branch_id)} testid="home-num-sections_unmarked" />
                </div>
              </div>
            )}
          />
        </HomeCardBox>
      );
    }
    case 'substitutions_today':
      return (
        <HomeCardBox card={card} title={t('home.card.substitutions_today')} href="/os/substitution" badge={x?.uncovered ? <Badge tone="red">{t('home.uncovered', { n: x.uncovered })}</Badge> : undefined}>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Num label={t('metric.substitutions_today')} value={x?.total ?? 0} onOpen={() => open('substitutions_today')} testid="home-num-substitutions_today" />
            <Num label={t('metric.substitutions_uncovered')} value={x?.uncovered ?? 0} tone={x?.uncovered ? 'red' : 'green'} onOpen={() => open('substitutions_uncovered')} />
          </div>
          <Rows
            rows={x?.rows ?? []}
            empty={t('home.noSubstitutions')}
            render={(r) => (
              <div className={rowCls}>
                <span className="w-8 shrink-0 text-xs text-slate-500">{t('home.periodShort', { n: r.period_seq })}</span>
                <span className="min-w-0 flex-1 truncate">
                  {r.section} · {r.absent} → {r.substitute ?? t('home.noSubstitute')}
                </span>
                <StatusBadge status={r.status} />
              </div>
            )}
          />
        </HomeCardBox>
      );
    case 'approvals':
      return (
        <HomeCardBox card={card} title={t('home.card.approvals')} href="/os/approvals">
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Num label={t('metric.approvals_pending_me')} value={x?.pending_me ?? 0} tone={x?.pending_me ? 'amber' : 'green'} onOpen={() => open('approvals_pending_me')} testid="home-num-approvals_pending_me" />
            {x?.pending_branch !== null && x?.pending_branch !== undefined && <Num label={t('metric.approvals_pending')} value={x.pending_branch} onOpen={() => open('approvals_pending')} />}
          </div>
          <Rows
            rows={x?.rows ?? []}
            empty={t('home.nothingWaiting')}
            render={(r) => (
              <Link href={`/os/approvals/${r.id}`} className={cx(rowCls, 'hover:bg-slate-50')}>
                <span className="min-w-0 flex-1 truncate">{r.title}</span>
                <span className="shrink-0 truncate text-xs text-slate-500">{r.applicant}</span>
              </Link>
            )}
          />
        </HomeCardBox>
      );
    case 'plan_alerts':
      return (
        <HomeCardBox card={card} title={t('home.card.plan_alerts')} href="/os/lesson-plans/pacing" badge={x?.critical ? <Badge tone="red">{t('home.critical', { n: x.critical })}</Badge> : undefined}>
          <Rows
            rows={x?.rows ?? []}
            empty={t('home.allOnPace')}
            render={(r) => (
              <Link href={`/os/lesson-plans/pacing?section_id=${r.section_id}&subject_id=${r.subject_id}`} className={cx(rowCls, 'hover:bg-slate-50')}>
                <span className={cx('h-2 w-2 shrink-0 rounded-full', r.status === 'critical' ? 'bg-red-500' : 'bg-amber-500')} aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  {r.section} · {r.subject}
                </span>
                <span className="shrink-0 text-xs text-slate-600">{t('home.daysBehind', { n: r.days_behind ?? 0 })}</span>
              </Link>
            )}
          />
          {x?.total > (x?.rows?.length ?? 0) && <p className="mt-2 text-xs text-slate-500">{t('home.andMore', { n: x.total - x.rows.length })}</p>}
        </HomeCardBox>
      );
    case 'fees_due': {
      const f = erp.data?.fees_due as Row | undefined;
      return (
        <HomeCardBox card={card} title={t('home.card.fees_due')} href={erp.data?.linked ? '/erp/fees/dues' : undefined}>
          {erp.status === null ? (
            <Loading />
          ) : !erp.data?.linked ? (
            <ErpSignIn />
          ) : !f?.allowed ? (
            <p className="text-sm text-slate-500">{t('home.erpNoFees')}</p>
          ) : (
            <>
              <Num label={t('home.overdueInstalments', { n: f.instalments })} value={inr(f.total, lang)} tone={f.total > 0 ? 'amber' : 'green'} testid="home-num-fees_due" />
              <Rows
                rows={f.branches ?? []}
                empty={t('home.noFeesDue')}
                render={(b) => (
                  <div className={rowCls}>
                    <span className="min-w-0 flex-1 truncate">{b.branch ?? t('home.allBranches')}</span>
                    <span className="shrink-0 tabular-nums">{inr(b.amount, lang)}</span>
                  </div>
                )}
              />
            </>
          )}
        </HomeCardBox>
      );
    }
    case 'admissions': {
      const steps = funnel(crm.data?.kpis as Row | undefined);
      return (
        <HomeCardBox card={card} title={t('home.card.admissions')} href={crm.data ? '/crm/reports' : '/crm'} badge={crm.data?.year ? <Badge>{crm.data.year}</Badge> : undefined}>
          {crm.status === null ? (
            <Loading />
          ) : !crm.data ? (
            <p className="text-sm text-slate-500">{t('home.crmUnavailable')}</p>
          ) : (
            <ol className="space-y-2" data-testid="home-funnel">
              {steps.map((s) => (
                <li key={s.key} data-testid={`home-funnel-${s.key}`} data-n={s.n}>
                  <div className="mb-1 flex justify-between text-xs text-slate-600">
                    <span>{t(`home.funnel.${s.key}`)}</span>
                    <span className="tabular-nums">
                      {s.n} · {s.pct}%
                    </span>
                  </div>
                  <Bar value={s.n} total={steps[0]!.n} tone={s.key === 'admitted' ? 'brand' : 'amber'} />
                </li>
              ))}
            </ol>
          )}
        </HomeCardBox>
      );
    }
    case 'my_periods':
      return (
        <HomeCardBox card={card} title={t('home.card.my_periods')} href="/os">
          {x?.holiday ? (
            <p className="text-sm text-slate-500">{t('myDay.holiday')}</p>
          ) : x?.on_leave ? (
            <p className="text-sm text-slate-500">{t('myDay.onLeave')}</p>
          ) : (
            <Rows
              rows={x?.rows ?? []}
              empty={t('home.noPeriods')}
              render={(i) => {
                const href = i.kind === 'substitution' ? (i.ref ? `/os/lesson-plans/cover/${i.ref}` : null) : `/os/class-log?section_id=${i.meta?.section_id}&subject_id=${i.meta?.subject_id}&period_seq=${i.meta?.period_seq}`;
                const body = (
                  <>
                    <span className="w-14 shrink-0 text-xs tabular-nums text-slate-500">{i.start ?? '—'}</span>
                    <span className="min-w-0 flex-1 truncate">{i.title}</span>
                    {i.kind === 'substitution' && <Badge tone="purple">{t('myDay.kind.substitution')}</Badge>}
                    {i.meta?.logged && <Badge tone="green">{t('myDay.logged')}</Badge>}
                  </>
                );
                return href ? (
                  <Link href={href} className={cx(rowCls, 'hover:bg-slate-50')}>
                    {body}
                  </Link>
                ) : (
                  <div className={rowCls}>{body}</div>
                );
              }}
            />
          )}
        </HomeCardBox>
      );
    case 'my_substitutions':
      return (
        <HomeCardBox card={card} title={t('home.card.my_substitutions')} href="/os/lesson-plans/cover">
          <Rows
            rows={x?.rows ?? []}
            empty={t('home.noCovers')}
            render={(i) => (
              <Link href={i.ref ? `/os/lesson-plans/cover/${i.ref}` : '/os/lesson-plans/cover'} className={cx(rowCls, 'hover:bg-slate-50')}>
                <span className="w-14 shrink-0 text-xs tabular-nums text-slate-500">{i.start ?? '—'}</span>
                <span className="min-w-0 flex-1 truncate">{i.title}</span>
                <span className="text-xs text-brand-700">{t('home.coverLesson')}</span>
              </Link>
            )}
          />
        </HomeCardBox>
      );
    case 'plan_of_day':
      return (
        <HomeCardBox card={card} title={t('home.card.plan_of_day')} href="/os/lesson-plans">
          <Rows
            rows={x?.rows ?? []}
            empty={t('home.noPeriods')}
            render={(p) => (
              <Link href={p.plan_id ? `/os/lesson-plans/${p.plan_id}` : '/os/lesson-plans/new'} className={cx(rowCls, 'hover:bg-slate-50')}>
                <span className="w-8 shrink-0 text-xs text-slate-500">{t('home.periodShort', { n: p.period_seq })}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {p.section} · {p.subject}
                  </span>
                  <span className="block truncate text-xs text-slate-500">{p.topic ?? (p.plan_id ? t('home.planNoTopic') : t('home.noPlanYet'))}</span>
                </span>
                {p.plan_status ? <StatusBadge status={p.plan_status} /> : <Badge tone="amber">{t('home.writePlan')}</Badge>}
              </Link>
            )}
          />
        </HomeCardBox>
      );
    case 'reflections':
      return (
        <HomeCardBox card={card} title={t('home.card.reflections')} href="/os/lesson-plans/reflect">
          <div className="grid grid-cols-2 gap-2">
            <Num label={t('home.reflectPending')} value={x?.pending ?? 0} tone={x?.pending ? 'amber' : 'green'} testid="home-num-reflections" />
            <Num label={t('home.reflectDone')} value={x?.done ?? 0} />
          </div>
          {x?.pending > 0 && (
            <Link href="/os/lesson-plans/reflect" className="mt-3 flex min-h-[44px] items-center justify-center rounded-md bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
              {t('home.reflectNow')}
            </Link>
          )}
        </HomeCardBox>
      );
    case 'marks_to_enter': {
      const m = erp.data?.marks_to_enter as Row | undefined;
      return (
        <HomeCardBox card={card} title={t('home.card.marks_to_enter')} href={erp.data?.linked ? '/erp/assessments' : undefined}>
          {erp.status === null ? (
            <Loading />
          ) : !erp.data?.linked ? (
            <ErpSignIn />
          ) : !m?.allowed ? (
            <p className="text-sm text-slate-500">{t('home.erpNoStaff')}</p>
          ) : (
            <Rows
              rows={m.rows ?? []}
              empty={t('home.noMarksDue')}
              render={(r) => (
                <Link href={`/erp/assessments/${r.id}`} className={cx(rowCls, 'hover:bg-slate-50')}>
                  <span className="min-w-0 flex-1 truncate">
                    {r.name} · {r.section} · {r.subject}
                  </span>
                  {r.entry_deadline && <Badge tone={r.overdue ? 'red' : 'gray'}>{r.entry_deadline}</Badge>}
                </Link>
              )}
            />
          )}
        </HomeCardBox>
      );
    }
    case 'plan_reviews':
      return (
        <HomeCardBox card={card} title={t('home.card.plan_reviews')} href="/os/lesson-plans/dashboard">
          <div className="mb-3">
            <Num label={t('metric.plans_awaiting_review')} value={x?.total ?? 0} tone={x?.total ? 'amber' : 'green'} onOpen={() => open('plans_awaiting_review')} testid="home-num-plans_awaiting_review" />
          </div>
          <Rows
            rows={x?.rows ?? []}
            empty={t('home.nothingWaiting')}
            render={(r) => (
              <Link href={`/os/lesson-plans/${r.id}`} className={cx(rowCls, 'hover:bg-slate-50')}>
                <span className="min-w-0 flex-1 truncate">
                  {r.teacher} · {r.subject}
                </span>
                <span className="shrink-0 text-xs text-slate-500">{r.plan_date}</span>
              </Link>
            )}
          />
        </HomeCardBox>
      );
    case 'pacing_by_subject':
      return (
        <HomeCardBox card={card} title={t('home.card.pacing_by_subject')} href="/os/lesson-plans/pacing">
          <Rows
            rows={x ?? []}
            empty={t('home.noPacing')}
            render={(s) => {
              const total = s.on_track + s.at_risk + s.critical;
              return (
                <div className="space-y-1 px-4 py-2">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium">{s.subject}</span>
                    {s.critical > 0 && <Badge tone="red">{t('home.critical', { n: s.critical })}</Badge>}
                    {s.at_risk > 0 && <Badge tone="amber">{t('home.atRisk', { n: s.at_risk })}</Badge>}
                  </div>
                  <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100" role="img" aria-label={t('home.pacingAria', { ok: s.on_track, risk: s.at_risk, critical: s.critical })}>
                    <div className="bg-green-500" style={{ width: `${(s.on_track / total) * 100}%` }} />
                    <div className="bg-amber-500" style={{ width: `${(s.at_risk / total) * 100}%` }} />
                    <div className="bg-red-500" style={{ width: `${(s.critical / total) * 100}%` }} />
                  </div>
                </div>
              );
            }}
          />
        </HomeCardBox>
      );
    default:
      return null;
  }
}

function ErpSignIn() {
  const { t } = useApp();
  return (
    <div className="space-y-2 text-sm text-slate-600">
      <p>{t('home.erpSignIn')}</p>
      <Link href="/erp/login" className="inline-flex min-h-[44px] items-center rounded-md border border-slate-300 bg-white px-4 font-medium text-brand-700 md:min-h-[40px]">
        {t('home.erpSignInLink')}
      </Link>
    </div>
  );
}
