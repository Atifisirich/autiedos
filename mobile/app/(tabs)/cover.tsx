import { useRouter } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { post } from '../../src/api';
import { send } from '../../src/outbox';
import { errorText } from '../../src/lib/errors';
import { openOffers, type Offer } from '../../src/lib/today';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Banner, Btn, Card, ErrorNote, Heading, Loading, Pill, s, T } from '../../src/ui';

interface CoverRow { id: string; date: string; period_seq: number; section: string; subject: string | null; cover_plan_id: string | null; handoff: { delivered: boolean | null; opened_at: string | null } | null }

/**
 * Substitution alerts: requests offered to this teacher (accept / decline; ranking, expiry and escalation run on the
 * server) and the periods this teacher covers, with the cover plan and the "delivered" hand-back.
 */
export default function Cover() {
  const { t, has } = useSession();
  const router = useRouter();
  const offers = useLoad<Offer[]>('/substitution/offers/mine');
  const covers = useLoad<CoverRow[]>(has('substitution') ? '/planning/cover/mine' : null);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const open = openOffers(offers.data);
  const reload = () => void Promise.all([offers.reload(), covers.reload()]);

  const answer = async (id: string, accept: boolean) => {
    setBusy(id);
    setNote(null);
    try {
      const r = await post<{ status: 'accepted' | 'declined' | 'expired' }>(`/substitution/offers/${id}/respond`, { accept });
      setNote({ ok: r.status !== 'expired', text: t(`tts.offers.done.${r.status}`) });
      reload();
    } catch (e) {
      setNote({ ok: false, text: errorText(t, e) });
    } finally {
      setBusy(null);
    }
  };
  const delivered = async (id: string, yes: boolean) => {
    setBusy(id);
    try {
      const r = await send('POST', `/planning/cover/${id}/delivered`, { delivered: yes });
      setNote({ ok: true, text: r === 'queued' ? t('status.queued') : yes ? t('lesson2.cover.deliveredAt') : t('lesson2.cover.notDeliveredAt') });
      void covers.reload();
    } catch (e) {
      setNote({ ok: false, text: errorText(t, e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <ScrollView style={s.screen} refreshControl={<RefreshControl refreshing={offers.loading || covers.loading} onRefresh={reload} />}>
      {note && <Banner tone={note.ok ? 'good' : 'bad'} text={note.text} />}
      <Heading>{t('tts.offers.mine')}</Heading>
      {!offers.data && offers.loading && <Loading />}
      <ErrorNote error={offers.error} />
      {open.map((o) => (
        <Card key={o.id} tone="amber">
          <T bold>{t('tts.offers.cardTitle', { subject: o.subject_name ?? '', section: o.section_name })}</T>
          <T sub>{`${o.date} · ${t('lesson2.reflect.period', { n: o.period_seq })}`}</T>
          <T>{t('tts.offers.for', { name: o.absent_name })}</T>
          {o.expires_at && <T sub>{`${t('tts.offers.answerBy')} ${new Date(o.expires_at).toLocaleString()}`}</T>}
          <View style={s.row}>
            <Btn small title={t('tts.offers.accept')} disabled={busy === o.id} onPress={() => void answer(o.id, true)} />
            <Btn small kind="secondary" title={t('tts.offers.decline')} disabled={busy === o.id} onPress={() => void answer(o.id, false)} />
          </View>
        </Card>
      ))}
      {offers.data && open.length === 0 && <T sub style={{ paddingHorizontal: 14 }}>{t('common.nothingHere')}</T>}

      <Heading>{t('lesson2.cover.mine')}</Heading>
      <ErrorNote error={covers.error} />
      {(covers.data ?? []).map((c) => (
        <Card key={c.id}>
          <T bold>{`${c.subject ?? ''} · ${c.section}`}</T>
          <T sub>{`${c.date} · ${t('lesson2.reflect.period', { n: c.period_seq })}`}</T>
          <View style={s.row}>
            {c.handoff?.delivered === true && <Pill tone="green" text={t('lesson2.cover.deliveredShort')} />}
            {c.handoff?.delivered === false && <Pill tone="red" text={t('lesson2.cover.notDeliveredAt')} />}
            {c.cover_plan_id ? <Pill tone="purple" text={t('substitution.coverReady')} /> : null}
          </View>
          <View style={s.row}>
            {c.cover_plan_id && <Btn small kind="secondary" title={t('lesson2.cover.open')} onPress={() => router.push({ pathname: '/plan/[id]', params: { id: c.cover_plan_id! } })} />}
            {c.handoff?.delivered == null && <Btn small title={t('lesson2.cover.delivered')} disabled={busy === c.id} onPress={() => void delivered(c.id, true)} />}
            {c.handoff?.delivered == null && <Btn small kind="secondary" title={t('lesson2.cover.notDelivered')} disabled={busy === c.id} onPress={() => void delivered(c.id, false)} />}
          </View>
        </Card>
      ))}
      {covers.data && covers.data.length === 0 && <T sub style={{ paddingHorizontal: 14 }}>{t('lesson2.cover.none')}</T>}
      <View style={{ height: 24 }} />
    </ScrollView>
  );
}
