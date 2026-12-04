import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { LANGUAGES, LANGUAGE_NAMES, type SignInResult } from '@autoed/shared';
import { DEV_LOGIN } from '../src/config';
import { post } from '../src/api';
import { errorText } from '../src/lib/errors';
import { useSession } from '../src/session';
import { Banner, Btn, Chip, Field, colors, s } from '../src/ui';

type Mode = 'demo' | 'code' | 'password';

/**
 * Staff sign-in, the same flow as the web shell (docs/adr/shell-and-login.md): a one-time code by SMS or e-mail, or a
 * password. Every attempt goes through the school server (POST /auth/*), which checks it with Supabase Auth, applies the
 * rate limits and lockout, and returns the AutoEd session token. Staff are invited by the school; no self sign-up.
 */
export default function Login() {
  const { signIn, t, lang, setLang } = useSession();
  const [mode, setMode] = useState<Mode>(DEV_LOGIN ? 'demo' : 'code');
  const [identity, setIdentity] = useState('');
  const [secret, setSecret] = useState('');
  const [sent, setSent] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const switchMode = (m: Mode) => (setMode(m), setSecret(''), setSent(false), setError(null), setInfo(null));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = identity.trim();
      if (mode === 'demo') return await signIn(await post<SignInResult>('/auth/dev-login', { email: id }));
      if (mode === 'password') return await signIn(await post<SignInResult>('/auth/password', { identifier: id, password: secret }));
      if (!sent) {
        const r = await post<{ channel: 'email' | 'phone' }>('/auth/otp/start', { identifier: id });
        setSent(true);
        setInfo(r.channel === 'phone' ? t('shell.login.codeSentPhone') : t('shell.login.codeSentEmail'));
        return;
      }
      await signIn(await post<SignInResult>('/auth/otp/verify', { identifier: id, code: secret.trim(), purpose: 'login' }));
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const label = mode === 'code' && !sent ? t('login.sendCode') : mode === 'code' ? t('login.verify') : t('login.signIn');
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 20, paddingTop: 72, gap: 12 }} keyboardShouldPersistTaps="handled">
      <Text style={{ fontSize: 28, fontWeight: '700', color: colors.brand }}>{t('shell.appName')}</Text>
      <Text style={{ color: colors.sub }}>{t('login.subtitle')}</Text>
      <View style={s.row}>
        {DEV_LOGIN && <Chip label={t('shell.login.demo')} on={mode === 'demo'} onPress={() => switchMode('demo')} />}
        <Chip label={t('shell.login.withCode')} on={mode === 'code'} onPress={() => switchMode('code')} />
        <Chip label={t('shell.login.withPassword')} on={mode === 'password'} onPress={() => switchMode('password')} />
      </View>
      <Field label={mode === 'demo' ? t('login.email') : t('login.phoneOrEmail')} value={identity} onChangeText={setIdentity} autoCapitalize="none" autoComplete="username" keyboardType="email-address" editable={!(mode === 'code' && sent)} />
      {mode === 'password' && <Field label={t('shell.login.password')} value={secret} onChangeText={setSecret} secureTextEntry autoComplete="current-password" />}
      {mode === 'code' && sent && <Field label={t('login.code')} value={secret} onChangeText={setSecret} keyboardType="number-pad" autoComplete="sms-otp" />}
      {info && <Banner tone="good" text={info} />}
      {error && <Banner tone="bad" text={error} />}
      <Btn title={label} disabled={busy || identity.trim().length < 3 || (mode !== 'demo' && (mode === 'password' || sent) && !secret)} onPress={() => void submit()} />
      {mode === 'code' && sent && <Btn kind="secondary" title={t('shell.login.changeIdentity')} onPress={() => switchMode('code')} />}
      <Text style={{ color: colors.sub, fontSize: 12 }}>{t('login.invitedOnly')}</Text>
      <View style={{ flexDirection: 'row', gap: 16, marginTop: 12 }}>
        {LANGUAGES.map((l) => (
          <Text key={l} accessibilityRole="button" onPress={() => void setLang(l)} style={{ fontWeight: l === lang ? '700' : '400', color: l === lang ? colors.brand : colors.sub, padding: 6 }}>{LANGUAGE_NAMES[l]}</Text>
        ))}
      </View>
    </ScrollView>
  );
}
