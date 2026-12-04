'use client';
/**
 * Substitution board: uncovered periods first, ranked suggestions with the reasons, one-tap assign or an offer the teacher
 * accepts or declines (a decline goes to the next candidate), the fairness ledger over the term. Teachers see their offers
 * as large cards that work at phone width (docs/timetable-specialty.md).
 */
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useApp } from '@/lib/app';
import { post, useApi } from '@/lib/api';
import { useLookups, opts } from '@/lib/lookups';
import { Badge, Button, Card, DateText, ErrorBox, Field, Input, PageHeader, Select, Stat, StatusBadge, Table, Tabs, useAction } from '@/components/ui';
import { localToday } from '@/lib/today';

const FACTORS = ['subject', 'free', 'fairness', 'familiarity', 'consecutive', 'travel'];

function MyOffers({ highlight }: { highlight?: string | null }) {
  const { t } = useApp();
  const offers = useApi<any[]>('/substitution/offers/mine');
  const a = useAction();
  const [done, setDone] = useState<string | null>(null);
  const open = (offers.data ?? []).filter((o) => o.status === 'offered');
  const respond = async (id: string, accept: boolean) => {
    const r = await a.run(() => post<{ status: string }>(`/substitution/offers/${id}/respond`, { accept }));
    if (r) {
      setDone(r.status);
      offers.reload();
    }
  };
  if (!open.length && !done) return null;
  return (
    <div className="mb-4 space-y-3" data-testid="my-offers">
      <h2 className="text-base font-semibold">{t('tts.offers.mine')}</h2>
      {done && <Badge tone={done === 'accepted' ? 'green' : 'gray'}>{t(`tts.offers.done.${done}`)}</Badge>}
      {open.map((o) => (
        <Card key={o.id} className={highlight === o.id ? 'ring-2 ring-brand-500' : ''}>
          <div data-testid="offer-card">
            <p className="text-lg font-semibold">{t('tts.offers.cardTitle', { subject: o.subject_name ?? '', section: o.section_name })}</p>
            <p className="text-sm text-slate-700">
              <DateText value={o.date} /> · {t('tto.period', { n: o.period_seq })}
            </p>
            <p className="text-sm text-slate-500">{t('tts.offers.for', { name: o.absent_name })}</p>
            {o.expires_at && (
              <p className="text-xs text-amber-700">
                {t('tts.offers.answerBy')} <DateText value={o.expires_at} withTime />
              </p>
            )}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button className="min-h-[48px]" disabled={a.busy} onClick={() => respond(o.id, true)} data-testid="offer-accept">
                {t('tts.offers.accept')}
              </Button>
              <Button className="min-h-[48px]" variant="secondary" disabled={a.busy} onClick={() => respond(o.id, false)} data-testid="offer-decline">
                {t('tts.offers.decline')}
              </Button>
            </div>
          </div>
        </Card>
      ))}
      <ErrorBox error={a.error} />
    </div>
  );
}

function SubstitutionScreen() {
  const { t, can } = useApp();
  const lk = useLookups();
  const sp = useSearchParams();
  const manager = can('substitution', 'view', 3);
  const [tab, setTab] = useState(manager && !sp.get('offer') ? 'board' : 'mine');
  const [date, setDate] = useState(sp.get('date') ?? localToday());
  const board = useApi<any[]>(tab === 'board' ? `/substitution?date=${date}` : null);
  const mine = useApi<any[]>(tab === 'mine' ? '/substitution/mine' : null);
  const reports = useApi<any>(tab === 'reports' ? '/substitution/reports' : null);
  const ledger = useApi<any>(tab === 'ledger' ? '/substitution/ledger' : null);
  const a = useAction();
  const [absent, setAbsent] = useState('');
  const [pick, setPick] = useState<Record<string, string>>({});
  const [why, setWhy] = useState<string | null>(null);
  const assign = async (id: string, resolution: string, staff?: string) => (await a.run(() => post('/substitution/assign', { substitution_id: id, resolution, substitute_staff_id: staff ?? null }))) && board.reload();
  const offer = async (id: string, staff?: string) => (await a.run(() => post('/substitution/offers', { substitution_id: id, staff_id: staff ?? null }))) && board.reload();
  const rows = [...(board.data ?? [])].sort((x, y) => Number(x.status === 'assigned') - Number(y.status === 'assigned'));
  return (
    <div>
      <PageHeader title={t('nav.substitution')} />
      {/* offers waiting for the signed-in teacher come first, whatever tab is open (HODs and coordinators teach too) */}
      <MyOffers highlight={sp.get('offer')} />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ...(manager ? [{ value: 'board', label: t('substitution.board') }] : []),
          { value: 'mine', label: t('substitution.mine') },
          ...(manager ? [{ value: 'ledger', label: t('tts.ledger.tab') }, { value: 'reports', label: t('substitution.reports') }] : []),
        ]}
      />
      {tab === 'board' && (
        <>
          <Card className="mb-4">
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t('common.date')}>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              {can('substitution', 'create') && (
                <>
                  <Field label={t('substitution.markAbsent')}>
                    <Select value={absent} onChange={(e) => setAbsent(e.target.value)} placeholder={t('common.choose')} options={opts(lk?.staff.filter((s) => s.is_teaching), (s) => s.full_name)} />
                  </Field>
                  <Button disabled={!absent || a.busy} onClick={async () => (await a.run(() => post('/substitution/mark-absent', { staff_id: absent, date }))) && (setAbsent(''), board.reload())}>
                    {t('substitution.createSlots')}
                  </Button>
                </>
              )}
              {can('substitution', 'assign') && (
                <Button variant="ghost" disabled={a.busy} onClick={async () => (await a.run(() => post('/substitution/offers/sweep', {}))) && board.reload()}>
                  {t('tts.offers.sweep')}
                </Button>
              )}
            </div>
          </Card>
          <Card>
            <Table
              rows={rows}
              columns={[
                { key: 'period_seq', header: t('timetable.period') },
                { key: 'section_name', header: t('common.section') },
                { key: 'subject_name', header: t('common.subject') },
                { key: 'absent_name', header: t('substitution.absent') },
                { key: 'status', header: t('common.status'), render: (r) => <StatusBadge status={r.status} /> },
                {
                  key: 'sub',
                  header: t('substitution.substitute'),
                  render: (r) =>
                    r.substitute_name ??
                    (r.resolution && r.resolution !== 'substitute' ? (
                      t(`resolution.${r.resolution}`)
                    ) : r.offer_status === 'offered' ? (
                      <span data-testid="offer-pending">
                        <Badge tone="purple">{t('tts.offers.waiting', { name: r.offer_staff_name })}</Badge>
                      </span>
                    ) : r.declined_count ? (
                      <Badge tone="amber">{t('tts.offers.declinedCount', { n: r.declined_count })}</Badge>
                    ) : (
                      '—'
                    )),
                },
                {
                  key: 'act',
                  header: '',
                  render: (r) => {
                    if (r.status === 'assigned' || r.status === 'resolved_other' || !can('substitution', 'edit')) return null;
                    const chosen = pick[r.id] ?? r.ranked?.[0]?.staffId ?? '';
                    const c = (r.ranked ?? []).find((x: any) => x.staffId === chosen);
                    return (
                      <div className="flex flex-wrap items-center gap-1">
                        <Select aria-label={t('substitution.substitute')} value={chosen} onChange={(e) => setPick({ ...pick, [r.id]: e.target.value })} options={(r.ranked ?? []).map((x: any) => ({ value: x.staffId, label: `${x.rank}. ${x.name}${x.sameSubjectAndWing ? ' ★' : ''}${x.score !== undefined ? ` · ${x.score}` : ''} (${t('substitution.load', { today: x.periodsToday, week: x.subsThisWeek })})` }))} className="w-72" />
                        <Button size="sm" disabled={a.busy || !chosen} onClick={() => assign(r.id, 'substitute', chosen)}>
                          {t('substitution.assign')}
                        </Button>
                        {can('substitution', 'assign') && (
                          <Button size="sm" variant="secondary" disabled={a.busy || !chosen} onClick={() => offer(r.id, chosen)} data-testid="send-offer">
                            {t('tts.offers.send')}
                          </Button>
                        )}
                        {c?.factors && (
                          <Button size="sm" variant="ghost" onClick={() => setWhy(why === r.id ? null : r.id)}>
                            {t('tts.why')}
                          </Button>
                        )}
                        {['combine', 'library', 'games', 'supervision'].map((x) => (
                          <Button key={x} size="sm" variant="ghost" onClick={() => assign(r.id, x)}>
                            {t(`resolution.${x}`)}
                          </Button>
                        ))}
                        {why === r.id && c?.factors && (
                          <ul className="mt-1 w-full text-[11px] text-slate-600">
                            {FACTORS.map((f) => (
                              <li key={f}>{t('tts.factorLine', { what: t(`tto.factor.${f}`), value: Math.round((c.factors[f] ?? 0) * 100) })}</li>
                            ))}
                            <li>{t('tts.termSubs', { n: c.termSubs ?? 0 })}</li>
                          </ul>
                        )}
                      </div>
                    );
                  },
                },
              ]}
            />
            <ErrorBox error={a.error} />
          </Card>
        </>
      )}
      {tab === 'mine' && (
        <>
          <Card title={t('substitution.mine')}>
            <Table rows={mine.data} columns={[{ key: 'date', header: t('common.date'), render: (r) => <DateText value={r.date} /> }, { key: 'period_seq', header: t('timetable.period') }, { key: 'section_name', header: t('common.section') }, { key: 'subject_name', header: t('common.subject') }, { key: 'cover', header: t('substitution.cover'), render: (r) => (r.cover_plan_id ? <Badge tone="green">{t('substitution.coverReady')}</Badge> : r.cover_note ?? '—') }]} />
          </Card>
        </>
      )}
      {tab === 'ledger' && ledger.data && (
        <div className="space-y-4" data-testid="ledger">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Stat label={t('tts.ledger.total')} value={ledger.data.total} />
            <Stat label={t('tts.ledger.index')} value={ledger.data.index.toFixed(2)} tone={ledger.data.index >= 0.9 ? 'green' : ledger.data.index >= 0.75 ? 'amber' : 'red'} />
            <Stat label={t('tts.ledger.period')} value={`${ledger.data.from} – ${ledger.data.to}`} />
          </div>
          <Card title={t('tts.ledger.title')}>
            <p className="mb-2 text-xs text-slate-500">{t('tts.ledger.hint')}</p>
            <Table
              rows={ledger.data.lines}
              rowKey={(r) => r.staffId}
              columns={[
                { key: 'name', header: t('common.person') },
                { key: 'taken', header: t('tts.ledger.taken') },
                { key: 'expected', header: t('tts.ledger.expected') },
                { key: 'balance', header: t('tts.ledger.balance'), render: (r) => <Badge tone={r.balance > 1 ? 'red' : r.balance < -1 ? 'blue' : 'green'}>{`${r.balance > 0 ? '+' : ''}${r.balance}`}</Badge> },
                { key: 'declined', header: t('tts.ledger.declined') },
                { key: 'teachingLoad', header: t('timetable.periodsWeek') },
                { key: 'freePerWeek', header: t('tts.ledger.free') },
              ]}
            />
          </Card>
        </div>
      )}
      {tab === 'reports' && reports.data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title={t('substitution.fairness')}>
            <Table rows={reports.data.fairness} rowKey={(r) => r.id} columns={[{ key: 'full_name', header: t('common.person') }, { key: 'substitutions', header: t('substitution.count') }]} />
          </Card>
          <Card title={t('substitution.register')}>
            <Table rows={reports.data.register} columns={[{ key: 'date', header: t('common.date') }, { key: 'period_seq', header: t('timetable.period') }, { key: 'section', header: t('common.section') }, { key: 'absent', header: t('substitution.absent') }, { key: 'substitute', header: t('substitution.substitute') }, { key: 'status', header: t('common.status'), render: (r) => <StatusBadge status={r.status} /> }]} />
          </Card>
        </div>
      )}
    </div>
  );
}

export default function Substitution() {
  return (
    <Suspense fallback={null}>
      <SubstitutionScreen />
    </Suspense>
  );
}
