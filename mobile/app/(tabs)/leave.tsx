import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { pickLabel } from '@autoed/shared';
import { post } from '../../src/api';
import { errorText } from '../../src/lib/errors';
import { localDate } from '../../src/lib/dates';
import { leaveBody, type LeaveForm } from '../../src/lib/forms';
import { useSession } from '../../src/session';
import { useLoad } from '../../src/useLoad';
import { Banner, Btn, Card, Chip, ErrorNote, Field, Heading, Pill, s, T } from '../../src/ui';

interface Balance { leave_type_id: string; key: string; name: string; name_i18n: Record<string, string>; unit: string; quota: number; available: number; requestable: number; pending: number }
interface Mine { id: string; type_name: string; name_i18n: Record<string, string>; start_date: string; end_date: string; days: number; status: string; half_day: string }
interface Pending { id: string; title: string; status: string; type_name: string; applicant_name: string; created_at: string }
interface Preview { days: number; errors: string[]; balance: { available: number } | null; clash_count: number }

const tone = (st: string) => (st === 'approved' ? 'green' : st === 'rejected' || st === 'cancelled' ? 'red' : 'amber') as 'green' | 'red' | 'amber';

/**
 * Leave: balances, a request (the server previews days, balance and colleagues away, then routes it for approval), my
 * requests, and requests waiting for my approval with approve / reject.
 */
export default function Leave() {
  const { t, lang, has } = useSession();
  const balances = useLoad<Balance[]>('/leave/balances');
  const mine = useLoad<Mine[]>('/leave/mine');
  const pending = useLoad<Pending[]>(has('approvals') ? '/approvals?view=pending_me' : null);
  const [form, setForm] = useState<LeaveForm>({ leave_type_id: '', start_date: localDate(), end_date: '', half_day: 'none', reason: '' });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<LeaveForm>) => (setForm((f) => ({ ...f, ...p })), setPreview(null));
  const reload = () => void Promise.all([balances.reload(), mine.reload(), pending.reload()]);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await f();
    } catch (e) {
      setNote({ ok: false, text: errorText(t, e) });
    } finally {
      setBusy(false);
    }
  };
  const checked = leaveBody(form);
  const check = () => checked.ok && run(async () => setPreview(await post<Preview>('/leave/preview', checked.body)));
  const apply = () =>
    checked.ok &&
    run(async () => {
      await post('/leave', checked.body);
      setNote({ ok: true, text: t('leave.submitted') });
      setForm((f) => ({ ...f, end_date: '', reason: '' }));
      setPreview(null);
      reload();
    });
  const act = (id: string, action: 'approve' | 'reject') =>
    run(async () => {
      await post(`/approvals/${id}/action`, { action });
      setNote({ ok: true, text: t('staffApp.decided', { status: t(`approvalAction.${action}`) }) });
      reload();
    });

  const dateOk = checked.ok;
  return (
    <ScrollView style={s.screen} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={balances.loading} onRefresh={reload} />}>
      {note && <Banner tone={note.ok ? 'good' : 'bad'} text={note.text} />}
      {(pending.data?.length ?? 0) > 0 && (
        <>
          <Heading>{t('staffApp.waitingForMe')}</Heading>
          {pending.data!.map((p) => (
            <Card key={p.id} tone="amber">
              <T bold>{p.title}</T>
              <T sub>{`${p.applicant_name} · ${p.type_name}`}</T>
              <View style={s.row}>
                <Btn small title={t('approvalAction.approve')} disabled={busy} onPress={() => void act(p.id, 'approve')} />
                <Btn small kind="danger" title={t('approvalAction.reject')} disabled={busy} onPress={() => void act(p.id, 'reject')} />
              </View>
            </Card>
          ))}
        </>
      )}

      <Heading>{t('leave.apply')}</Heading>
      <ErrorNote error={balances.error} />
      <Card>
        <T sub>{t('leave.type')}</T>
        <View style={s.row}>
          {(balances.data ?? []).map((b) => (
            <Chip key={b.leave_type_id} on={form.leave_type_id === b.leave_type_id} label={`${pickLabel(lang, b.name_i18n, b.name)} (${b.available})`} onPress={() => set({ leave_type_id: b.leave_type_id })} />
          ))}
        </View>
        {(() => {
          const b = balances.data?.find((x) => x.leave_type_id === form.leave_type_id);
          return b ? <T sub>{t('staffApp.available', { available: b.available, quota: b.quota })}</T> : null;
        })()}
        <Field label={t('leave.from')} placeholder={t('staffApp.dateHint')} value={form.start_date} onChangeText={(v) => set({ start_date: v })} keyboardType="numbers-and-punctuation" />
        <Field label={`${t('leave.to')} (${t('common.optional')})`} placeholder={t('staffApp.dateHint')} value={form.end_date} onChangeText={(v) => set({ end_date: v })} keyboardType="numbers-and-punctuation" />
        {(!form.end_date || form.end_date === form.start_date) && (
          <View style={s.row}>
            {(['none', 'first', 'second'] as const).map((h) => <Chip key={h} on={form.half_day === h} label={t(`halfDay.${h}`)} onPress={() => set({ half_day: h })} />)}
          </View>
        )}
        <Field label={t('staffApp.reason')} value={form.reason} onChangeText={(v) => set({ reason: v })} multiline maxLength={1000} />
        {!dateOk && !!form.start_date && <T sub>{t('staffApp.dateInvalid')}</T>}
        {preview && (
          <View style={{ gap: 4 }}>
            <T>{t('leave.preview', { days: preview.days, balance: preview.balance?.available ?? '-' })}</T>
            {preview.clash_count > 0 && <T sub>{t('leave.clashes', { count: preview.clash_count })}</T>}
            {preview.errors.map((e) => <Banner key={e} tone="bad" text={t(`error.${e}`)} />)}
          </View>
        )}
        <View style={s.row}>
          <Btn small kind="secondary" title={t('staffApp.check')} disabled={busy || !form.leave_type_id || !dateOk} onPress={() => void check()} />
          <Btn small title={t('common.submit')} disabled={busy || !form.leave_type_id || !dateOk || (preview?.errors.length ?? 0) > 0} onPress={() => void apply()} />
        </View>
      </Card>

      <Heading>{t('leave.mine')}</Heading>
      {(mine.data ?? []).map((m) => (
        <Card key={m.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <T bold>{pickLabel(lang, m.name_i18n, m.type_name)}</T>
            <Pill text={t(`status.${m.status}`)} tone={tone(m.status)} />
          </View>
          <T sub>{`${String(m.start_date).slice(0, 10)} → ${String(m.end_date).slice(0, 10)} · ${t('leave.days')}: ${m.days}`}</T>
        </Card>
      ))}
      {mine.data && mine.data.length === 0 && <T sub style={{ paddingHorizontal: 14 }}>{t('common.nothingHere')}</T>}
      <View style={{ height: 32 }} />
    </ScrollView>
  );
}
