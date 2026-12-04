import { useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { checkPassword, type SignInResult } from '@autoed/shared';
import { post } from '../src/api';
import { errorText } from '../src/lib/errors';
import { useSession } from '../src/session';
import { Banner, Btn, Field, colors, s } from '../src/ui';

/** The school asked for a new password (must_change_password): the shared password policy, then POST /auth/password/change. */
export default function Password() {
  const { t, signIn, signOut } = useSession();
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problems = pw ? checkPassword(pw) : [];
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn(await post<SignInResult>('/auth/password/change', { new_password: pw }));
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 20, paddingTop: 72, gap: 12 }} keyboardShouldPersistTaps="handled">
      <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }}>{t('shell.password.setTitle')}</Text>
      <Text style={{ color: colors.sub }}>{t('shell.password.mustChange')}</Text>
      <Field label={t('shell.password.new')} value={pw} onChangeText={setPw} secureTextEntry autoComplete="new-password" />
      <Field label={t('shell.password.confirm')} value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" />
      {problems.map((p) => <Banner key={p} tone="bad" text={t(`shell.password.problem.${p}`, { min: 10 })} />)}
      {!!again && again !== pw && <Banner tone="bad" text={t('shell.password.mismatch')} />}
      {error && <Banner tone="bad" text={error} />}
      <Btn title={t('shell.password.save')} disabled={busy || !pw || problems.length > 0 || pw !== again} onPress={() => void save()} />
      <Btn kind="secondary" title={t('nav.signOut')} onPress={() => void signOut()} />
    </ScrollView>
  );
}
