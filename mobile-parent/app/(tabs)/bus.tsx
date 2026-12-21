import { Linking } from 'react-native';
import { childName, etaMinutes, fmtTime, istToday, loadBus, loadDirectory, mapLink, tripState } from '@autoed/shared/erp-portal';
import { supabase } from '../../src/supabase';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Btn, Card, Empty, Failed, Loading, Pill, Row, Screen, T } from '../../src/ui';

/** Live bus: the position is polled every 10 s while the screen is open; "Open in maps" shows it on the phone's map app. */
export default function Bus() {
  const { child, L, lang } = useSession();
  const q = useLoad('bus', async () => {
    const dir = await loadDirectory(supabase, child!.id);
    return { dir, bus: dir.transport ? await loadBus(supabase, child!.id, dir.transport.route_id, istToday()) : null };
  }, { child: true, pollMs: 10000 });
  if (!child) return <Screen title={L('bus.title')}><Card><Empty text={L('home.noChildren')} /></Card></Screen>;
  const d = q.data;
  const t = d?.dir.transport;
  const trip = d?.bus?.trip ?? null;
  const state = tripState(trip);
  const pos = trip && trip.last_lat !== null && trip.last_lng !== null ? { lat: Number(trip.last_lat), lng: Number(trip.last_lng) } : null;
  const mine = d?.bus?.stops.find((x) => x.name === t?.stop);
  const eta = pos && mine?.lat != null && mine.lng != null && state === 'running_live' ? etaMinutes({ ...pos, speed: null }, { lat: Number(mine.lat), lng: Number(mine.lng) }) : null;
  const status = state === 'running_live' ? L('bus.live') : state === 'running_stale' ? (trip?.last_at ? L('bus.lastSeen', { time: fmtTime(trip.last_at, lang) }) : L('bus.noPosition')) : L('bus.noTrip');
  return (
    <Screen title={L('bus.title')} sub={childName(child)} onRefresh={q.reload} savedAt={q.savedAt}>
      {!d ? (q.loading ? <Loading cards={2} /> : <Failed retry={() => void q.reload()} />) : !t ? <Card><Empty text={L('bus.noRoute')} /></Card> : (
        <>
          <Card title={t.route}>
            <Pill tone={state === 'running_live' ? 'good' : 'warn'} text={status} />
            {trip?.delay_minutes ? <T tone="bad" bold>{L('bus.late', { n: trip.delay_minutes })}</T> : null}
            {eta !== null ? <T variant="title">{L('bus.eta', { n: eta })}</T> : null}
            {pos ? <Btn kind="secondary" title={L('bus.openMap')} onPress={() => void Linking.openURL(mapLink(pos.lat, pos.lng))} /> : null}
          </Card>
          <Card>
            <Row label={`${L('bus.stop')}: ${t.stop ?? '–'}`} left={L('bus.stop')} right={t.stop ?? '–'} />
            {t.vehicle ? <Row label={`${L('bus.vehicle')}: ${t.vehicle}`} left={L('bus.vehicle')} right={t.vehicle} /> : null}
            {t.driver ? <Row label={`${L('bus.driver')}: ${t.driver}`} left={L('bus.driver')} right={t.driver} /> : null}
          </Card>
        </>
      )}
    </Screen>
  );
}
