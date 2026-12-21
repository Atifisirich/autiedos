import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { REFLECTION_PACES, type ReflectionPace } from '@autoed/shared';
import { send } from '../src/outbox';
import { errorText } from '../src/lib/errors';
import { newClientId, reflectionBody } from '../src/lib/forms';
import type { ReflectPeriod } from '../src/lib/today';
import { useSession } from '../src/session';
import { Banner, Btn, Card, Chip, Field, s, T } from '../src/ui';

const PCTS = [0, 25, 50, 75, 100];

/**
 * Teach -> reflect -> adapt: a 20-second class-level reflection after a lesson (timing, a tap per exit-ticket question,
 * optional reteach note). Saved offline too; the next plan for this class opens with a warm-up built from it.
 */
export default function Reflect() {
  const { t } = useSession();
  const router = useRouter();
  const params = useLocalSearchParams<{ period: string }>();
  const period = useMemo<ReflectPeriod | null>(() => {
    try {
      return JSON.parse(params.period ?? '') as ReflectPeriod;
    } catch {
      return null;
    }
  }, [params.period]);
  const questions = period?.exit_questions.length ? period.exit_questions : [t('lesson2.reflect.understood')];
  const [pace, setPace] = useState<ReflectionPace | null>(null);
  const [minutes, setMinutes] = useState(5);
  const [pcts, setPcts] = useState<(number | null)[]>(questions.map(() => null));
  const [reteach, setReteach] = useState('');
  const [worked, setWorked] = useState('');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!period) return <Banner tone="bad" text={t('error.not_found')} />;

  const save = async () => {
    if (!pace) return;
    setBusy(true);
    try {
      const body = reflectionBody(period, { pace, minutes, pcts, reteach, worked }, newClientId());
      const r = await send('POST', '/planning/reflections', body as unknown as Record<string, unknown>);
      setMsg({ ok: true, text: r === 'queued' ? t('status.queued') : t('lesson2.reflect.saved', { section: period.section }) });
      setTimeout(() => router.back(), 900);
    } catch (e) {
      setMsg({ ok: false, text: errorText(t, e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={s.screen} keyboardShouldPersistTaps="handled">
      <Card>
        <T bold>{`${period.subject ?? ''} · ${period.section}`}</T>
        <T sub>{period.topic ?? t('lesson2.reflect.noPlan')}</T>
      </Card>
      <Card>
        <T bold>{t('lesson2.reflect.howWent')}</T>
        <View style={s.row}>
          {REFLECTION_PACES.map((p) => <Chip key={p} label={t(`lesson2.pace.${p}`)} on={pace === p} onPress={() => setPace(p)} />)}
        </View>
        {pace && pace !== 'as_planned' && (
          <>
            <T sub>{t('lesson2.reflect.byMinutes')}</T>
            <View style={s.row}>
              {[5, 10, 15].map((m) => <Chip key={m} label={t('staffApp.minutesBy', { n: m })} on={minutes === m} onPress={() => setMinutes(m)} />)}
            </View>
          </>
        )}
      </Card>
      <Card>
        <T bold>{period.exit_questions.length ? t('lesson2.reflect.exitTicket') : t('lesson2.reflect.understoodQ')}</T>
        {questions.map((q, k) => (
          <View key={k} style={{ gap: 4 }}>
            <T sub>{q}</T>
            <View style={s.row}>
              {PCTS.map((v) => <Chip key={v} label={`${v}%`} on={pcts[k] === v} onPress={() => setPcts((x) => x.map((y, i) => (i === k ? v : y)))} />)}
            </View>
          </View>
        ))}
      </Card>
      <Card>
        <Field label={t('lesson2.reflect.reteachQ')} placeholder={t('lesson2.reflect.reteachHint')} value={reteach} onChangeText={setReteach} maxLength={120} />
        <Field label={t('lesson2.reflect.workedQ')} value={worked} onChangeText={setWorked} maxLength={300} />
      </Card>
      {msg && <Banner tone={msg.ok ? 'good' : 'bad'} text={msg.text} />}
      <View style={{ padding: 12 }}>
        <Btn title={t('lesson2.reflect.save')} disabled={busy || !pace} onPress={() => void save()} />
        <T sub style={{ textAlign: 'center', fontSize: 12 }}>{t('lesson2.reflect.privacy')}</T>
      </View>
    </ScrollView>
  );
}
