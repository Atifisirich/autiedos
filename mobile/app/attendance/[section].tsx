import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { send } from '../../src/outbox';
import { errorText } from '../../src/lib/errors';
import { localDate } from '../../src/lib/dates';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Banner, Btn, ErrorNote, Loading, Pill, s, T, colors } from '../../src/ui';

const NEXT: Record<string, string> = { present: 'absent', absent: 'late', late: 'half_day', half_day: 'on_duty', on_duty: 'leave', leave: 'present' };
const TONE: Record<string, string> = { present: '#f0fdf4', absent: '#fee2e2', late: '#fef3c7', half_day: '#fef9c3', on_duty: '#dbeafe', leave: '#f1f5f9' };

interface Roster { students: { id: string; full_name: string; roll_no: number; status: string }[]; session: { submitted_at: string | null } | null }

/**
 * Student attendance for one section: everyone present by default, tap a name to cycle the status, submit. Works offline
 * (outbox). Edit windows, approvals for late changes and parent alerts are the server's (POST /student-attendance).
 */
export default function MarkAttendance() {
  const { t } = useSession();
  const { section, title } = useLocalSearchParams<{ section: string; title?: string }>();
  const today = localDate();
  const roster = useLoad<Roster>(section ? `/student-attendance/roster?section_id=${section}&date=${today}&session_key=day` : null);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setMarks(Object.fromEntries((roster.data?.students ?? []).map((x) => [x.id, x.status || 'present'])));
  }, [roster.data]);

  const absent = Object.values(marks).filter((m) => m === 'absent').length;
  const submit = async () => {
    setBusy(true);
    try {
      const r = await send('POST', '/student-attendance', { section_id: section, date: today, session_key: 'day', marks: Object.entries(marks).map(([student_id, status]) => ({ student_id, status })) });
      setMsg({ ok: true, text: r === 'queued' ? t('status.queued') : t('studentAtt.result.submitted') });
      void roster.reload();
    } catch (e) {
      setMsg({ ok: false, text: errorText(t, e) });
    } finally {
      setBusy(false);
    }
  };

  if (!roster.data) return roster.loading ? <Loading /> : <ErrorNote error={roster.error} />;
  return (
    <View style={s.screen}>
      <View style={{ padding: 12, gap: 4 }}>
        {title && <T bold>{title}</T>}
        <View style={s.row}>
          <Pill text={roster.data.session?.submitted_at ? t('studentAtt.marked') : t('studentAtt.notMarked')} tone={roster.data.session?.submitted_at ? 'green' : 'amber'} />
          <Pill text={`${t('mark.absent')}: ${absent}`} tone={absent ? 'red' : 'gray'} />
        </View>
        <T sub>{t('studentAtt.tapHint')}</T>
      </View>
      {roster.stale && <Banner text={t('staffApp.savedCopy')} />}
      <FlatList
        data={roster.data.students}
        keyExtractor={(x) => x.id}
        ListEmptyComponent={<T sub style={{ padding: 16 }}>{t('common.nothingHere')}</T>}
        renderItem={({ item }) => {
          const m = marks[item.id] ?? 'present';
          return (
            <Pressable accessibilityRole="button" accessibilityLabel={`${item.full_name}: ${t(`mark.${m}`)}`} onPress={() => setMarks((x) => ({ ...x, [item.id]: NEXT[x[item.id] ?? 'present'] ?? 'present' }))} style={{ backgroundColor: TONE[m], borderColor: colors.border, borderWidth: 1, borderRadius: 10, marginHorizontal: 12, marginVertical: 3, minHeight: 52, padding: 10, justifyContent: 'center' }}>
              <T bold>{`${item.roll_no}. ${item.full_name}`}</T>
              <T sub>{t(`mark.${m}`)}</T>
            </Pressable>
          );
        }}
      />
      {msg && <Banner tone={msg.ok ? 'good' : 'bad'} text={msg.text} />}
      <View style={{ padding: 12 }}>
        <Btn title={t('common.submit')} disabled={busy || !roster.data.students.length} onPress={() => void submit()} />
      </View>
    </View>
  );
}
