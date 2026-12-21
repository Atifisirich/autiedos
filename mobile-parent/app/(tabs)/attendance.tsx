import { View } from 'react-native';
import { addDays, attendanceSummary, attendanceTone, childName, fmtDate, istToday, loadMarks } from '@autoed/shared/erp-portal';
import { supabase } from '../../src/supabase';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Card, Divider, Empty, Failed, Loading, Pill, Row, Screen, T, useTheme } from '../../src/ui';

export default function Attendance() {
  const { child, L, lang } = useSession();
  const p = useTheme();
  const q = useLoad('attendance', () => loadMarks(supabase, child!.id, addDays(istToday(), -120)), { child: true });
  if (!child) return <Screen title={L('attendance.title')}><Card><Empty text={L('home.noChildren')} /></Card></Screen>;
  const sum = q.data ? attendanceSummary(q.data) : null;
  return (
    <Screen title={L('attendance.title')} sub={childName(child)} onRefresh={q.reload} savedAt={q.savedAt}>
      {!q.data ? (q.loading ? <Loading cards={2} /> : <Failed retry={() => void q.reload()} />) : q.data.length === 0 ? <Card><Empty text={L('attendance.none')} /></Card> : (
        <>
          <Card title={L('attendance.percent')}>
            <T variant="display" color={p.brandText}>{sum?.percent === null ? '–' : `${sum?.percent}%`}</T>
            <T small color={p.sub}>{L('attendance.days', { n: sum?.total ?? 0 })}</T>
          </Card>
          <Card title={L('attendance.recent')}>
            {q.data.slice(0, 30).map((m, i) => (
              <View key={m.date}>
                {i > 0 ? <Divider /> : null}
                <Row label={`${fmtDate(m.date, lang, true)}: ${L(`att.${m.status}`)}`} left={fmtDate(m.date, lang, true)} right={<Pill tone={attendanceTone(m.status)} text={L(`att.${m.status}`)} />} />
              </View>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}
