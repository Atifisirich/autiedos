import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { send } from '../../src/outbox';
import { errorText } from '../../src/lib/errors';
import { localDate } from '../../src/lib/dates';
import { buildToday, openOffers, reflectionsDue, type Day, type Offer, type ReflectToday } from '../../src/lib/today';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Banner, Btn, Card, ErrorNote, Loading, Pill, s, T } from '../../src/ui';

/** Today: check in, substitution requests, the day's timetable with attendance, lesson plan and reflection per period. */
export default function Today() {
  const { t, me, can, has } = useSession();
  const router = useRouter();
  const day = useLoad<Day>('/my-day');
  const teaching = !!me?.staff.is_teaching;
  const reflect = useLoad<ReflectToday>(teaching && has('lesson_planner') ? `/planning/reflect/today?date=${localDate()}` : null);
  const offers = useLoad<Offer[]>(teaching && has('timetable') ? '/substitution/offers/mine' : null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const d = day.data;
  const rows = useMemo(() => (d ? buildToday(d, reflect.data) : []), [d, reflect.data]);
  const waiting = openOffers(offers.data).length;
  const due = reflectionsDue(reflect.data);
  const reloadAll = () => void Promise.all([day.reload(), reflect.reload(), offers.reload()]);

  const punch = async (kind: 'in' | 'out') => {
    setBusy(true);
    setMsg(null);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') return setMsg(t('error.location_denied'));
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const r = await send('POST', '/attendance/check', { kind, lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy_m: pos.coords.accuracy ?? undefined, client_at: new Date().toISOString() });
      setMsg(r === 'queued' ? t('status.queued') : t('status.ok'));
      void day.reload();
    } catch (e) {
      setMsg(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  if (!d) return day.loading ? <Loading /> : <ScrollView style={s.screen} refreshControl={<RefreshControl refreshing={day.loading} onRefresh={reloadAll} />}><ErrorNote error={day.error} /></ScrollView>;
  return (
    <ScrollView style={s.screen} refreshControl={<RefreshControl refreshing={day.loading} onRefresh={reloadAll} />}>
      <View style={{ padding: 14, gap: 4 }}>
        <T bold style={{ fontSize: 20 }}>{t('myDay.greeting', { name: me?.staff.full_name ?? '' })}</T>
        <T sub>{d.date}</T>
        {d.holiday && <T sub>{t('myDay.holiday')}: {d.holiday}</T>}
        {d.on_leave && <T sub>{t('myDay.onLeave')}</T>}
      </View>
      {day.stale && <Banner text={t('staffApp.savedCopy')} />}
      {waiting > 0 && (
        <Card tone="amber" onPress={() => router.push('/(tabs)/cover')}>
          <T bold>{t('staffApp.offerAlert', { count: waiting })}</T>
          <Btn small title={t('tts.offers.mine')} onPress={() => router.push('/(tabs)/cover')} />
        </Card>
      )}
      {can('staff_attendance', 'create') && (
        <Card>
          <T bold>{t('attendance.today')}</T>
          <T sub>{d.attendance?.check_in_at ? `${t('attendance.checkedInAt')} ${new Date(d.attendance.check_in_at).toTimeString().slice(0, 5)}` : t('attendance.notCheckedIn')}</T>
          {d.attendance?.check_out_at && <T sub>{`${t('attendance.checkedOutAt')} ${new Date(d.attendance.check_out_at).toTimeString().slice(0, 5)}`}</T>}
          {!d.attendance?.check_in_at && <Btn title={t('attendance.checkIn')} disabled={busy} onPress={() => punch('in')} />}
          {d.attendance?.check_in_at && !d.attendance.check_out_at && <Btn title={t('attendance.checkOut')} kind="secondary" disabled={busy} onPress={() => punch('out')} />}
          {msg && <T sub>{msg}</T>}
        </Card>
      )}
      {(d.pending_approvals > 0 || d.unread > 0 || due > 0) && (
        <Card>
          {due > 0 && <T>{t('staffApp.reflectAlert', { count: due })}</T>}
          {d.pending_approvals > 0 && <T>{t('myDay.pendingApprovals', { count: d.pending_approvals })}</T>}
          {d.unread > 0 && <T>{t('myDay.unread', { count: d.unread })}</T>}
        </Card>
      )}
      {rows.map(({ key, item, sectionId, planId, topic, reflect: rp }) => (
        <Card key={key} tone={item.kind === 'substitution' ? 'amber' : undefined}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <T bold style={{ flexShrink: 1 }}>{item.title}</T>
            <T sub>{item.start ? `${item.start.slice(0, 5)}${item.end ? `–${item.end.slice(0, 5)}` : ''}` : t('myDay.anytime')}</T>
          </View>
          <View style={s.row}>
            <Pill text={t(`myDay.kind.${item.kind}`)} tone={item.kind === 'substitution' ? 'amber' : 'gray'} />
            {item.meta?.room && <Pill text={t('staffApp.room', { room: item.meta.room })} />}
            {item.meta?.logged && <Pill text={t('myDay.logged')} tone="green" />}
            {rp && <Pill text={rp.reflected ? t('lesson2.reflect.done') : t('lesson2.reflect.todo')} tone={rp.reflected ? 'green' : 'amber'} />}
          </View>
          {topic && <T sub>{`${t('plans.topic')}: ${topic}`}</T>}
          {(item.kind === 'period' || item.kind === 'substitution') && (
            <View style={s.row}>
              {sectionId && <Btn small kind="secondary" title={t('studentAtt.mark')} onPress={() => router.push({ pathname: '/attendance/[section]', params: { section: sectionId, title: item.title } })} />}
              {planId && <Btn small kind="secondary" title={t('plans.plan')} onPress={() => router.push({ pathname: '/plan/[id]', params: { id: planId } })} />}
              {rp && !rp.reflected && <Btn small title={t('lesson2.reflect.short')} onPress={() => router.push({ pathname: '/reflect', params: { period: JSON.stringify(rp) } })} />}
            </View>
          )}
        </Card>
      ))}
      {rows.length === 0 && <T sub style={{ padding: 16 }}>{t('myDay.empty')}</T>}
      <View style={{ height: 24 }} />
    </ScrollView>
  );
}
