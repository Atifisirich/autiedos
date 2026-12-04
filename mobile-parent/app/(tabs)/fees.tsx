import { Linking, View } from 'react-native';
import { childName, demandBalance, demandState, demandTotal, feeSummary, fmtDate, inr, istToday, loadFees } from '@autoed/shared/erp-portal';
import { supabase, WEB_BASE } from '../../src/supabase';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Btn, Card, Divider, Empty, Failed, Loading, Pill, Screen, T, s, useTheme } from '../../src/ui';

const STATE_TONE = { paid: 'good', overdue: 'bad', due: 'warn', partial: 'warn', closed: 'none' } as const;

/** Fees view. Paying opens the school's web portal (order + checkout), so the mobile app holds no payment code. */
export default function Fees() {
  const { child, L, lang } = useSession();
  const p = useTheme();
  const today = istToday();
  const q = useLoad('fees', () => loadFees(supabase, child!.id), { child: true });
  if (!child) return <Screen title={L('fees.title')}><Card><Empty text={L('home.noChildren')} /></Card></Screen>;
  const d = q.data;
  const fs = d ? feeSummary(d.demands, today) : null;
  return (
    <Screen title={L('fees.title')} sub={childName(child)} onRefresh={q.reload} savedAt={q.savedAt}>
      {!d ? (q.loading ? <Loading /> : <Failed retry={() => void q.reload()} />) : (
        <>
          <Card title={L('fees.due')} accent={fs && fs.overdue > 0 ? p.bad : undefined}>
            <T variant="display">{inr(fs?.due)}</T>
            {fs && fs.overdue > 0 ? <Pill tone="bad" text={L('home.overdueOf', { amount: inr(fs.overdue) })} /> : fs && fs.due === 0 ? <Pill tone="good" text={L('app.allPaid')} /> : null}
          </Card>
          {fs && fs.due > 0 && WEB_BASE ? <Btn title={L('app.payNow', { amount: inr(fs.due) })} hint={L('app.payHint')} onPress={() => void Linking.openURL(`${WEB_BASE}/erp/parent/fees`)} /> : null}
          {fs && fs.due > 0 ? <T small color={p.sub}>{L('fees.counterNote')}</T> : null}
          <Card title={L('fees.instalments')}>
            {d.demands.length === 0 ? <Empty text={L('fees.noFees')} /> : d.demands.map((x, i) => {
              const st = demandState(x, today);
              const name = `${x.head ?? ''} ${x.label ?? ''}`.trim();
              return (
                <View key={x.id}>
                  {i > 0 ? <Divider /> : null}
                  <View accessible accessibilityLabel={`${name}, ${L('fees.dueOn', { date: fmtDate(x.due_date, lang, true) })}, ${L(`fees.state.${st}`)}, ${L('fees.balance')} ${inr(demandBalance(x))}`} style={[s.row, { minHeight: 56, paddingVertical: 8 }]}>
                    <View style={{ flex: 1, gap: 4 }}>
                      <T bold>{name}</T>
                      <T small color={p.sub}>{L('fees.dueOn', { date: fmtDate(x.due_date, lang, true) })}</T>
                      <Pill tone={STATE_TONE[st]} text={L(`fees.state.${st}`)} />
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 2 }}>
                      <T>{inr(demandTotal(x))}</T>
                      <T small bold>{L('fees.balance')} {inr(demandBalance(x))}</T>
                    </View>
                  </View>
                </View>
              );
            })}
          </Card>
          <Card title={L('fees.receipts')}>
            {d.receipts.length === 0 ? <Empty text={L('fees.noReceipts')} /> : d.receipts.map((r, i) => (
              <View key={r.id}>
                {i > 0 ? <Divider /> : null}
                <View style={[s.row, { minHeight: 48 }]}><T>{L('fees.receiptNo', { no: r.receipt_no })} · {fmtDate(r.date, lang)}</T><T bold>{inr(r.total)}</T></View>
              </View>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}
