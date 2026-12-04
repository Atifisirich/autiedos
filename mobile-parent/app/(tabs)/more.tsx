import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Constants from 'expo-constants';
import { childName, NEEDS_NATIVE_REVIEW, PORTAL_LANGS } from '@autoed/shared/erp-portal';
import { registerPushStub } from '../../src/push';
import { useSession } from '../../src/session';
import { Banner, Btn, Card, Divider, Row, SchoolLogo, Screen, T, s, useTheme } from '../../src/ui';
import { TAP } from '../../src/lib/theme';

const NAMES = { en: 'English', hi: 'हिन्दी (Hindi)', te: 'తెలుగు (Telugu)' } as const;

export default function More() {
  const { L, lang, setLang, signOut, boot, brand, children } = useSession();
  const p = useTheme();
  const [push, setPush] = useState<'idle' | 'on' | 'off'>('idle');
  const version = Constants.expoConfig?.version ?? '';
  return (
    <Screen title={L('more.title')}>
      <Card title={L('more.profile')}>
        <T variant="heading">{boot?.member.display_name}</T>
        <View style={[s.row, { justifyContent: 'flex-start', minHeight: 56 }]}>
          <View style={{ borderRadius: 12, backgroundColor: brand.primary, padding: 4 }}><SchoolLogo size={40} /></View>
          <View style={{ flex: 1 }}><T small color={p.sub}>{L('more.school')}</T><T bold>{brand.name}</T></View>
        </View>
      </Card>
      {children.length > 0 && (
        <Card title={L('more.children')}>
          {children.map((c, i) => <View key={c.id}>{i > 0 ? <Divider /> : null}<Row left={childName(c)} sub={c.admission_no ?? undefined} /></View>)}
        </Card>
      )}
      <Card title={L('more.language')}>
        <View accessibilityRole="radiogroup" accessibilityLabel={L('more.language')}>
          {PORTAL_LANGS.map((l) => {
            const on = lang === l;
            return (
              <Pressable key={l} accessibilityRole="radio" accessibilityLabel={NAMES[l]} accessibilityState={{ selected: on, checked: on }} onPress={() => setLang(l)}
                style={({ pressed }) => [s.row, { minHeight: TAP, justifyContent: 'flex-start', opacity: pressed ? 0.6 : 1 }]}>
                <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? p.brandText : p.muted, alignItems: 'center', justifyContent: 'center' }}>
                  {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: p.brandText }} /> : null}
                </View>
                <T bold={on}>{NAMES[l]}</T>
              </Pressable>
            );
          })}
        </View>
        <T small color={p.sub}>{L('more.languageHint')}</T>
        {NEEDS_NATIVE_REVIEW.includes(lang) ? <T small color={p.sub}>{L('more.languageReview')}</T> : null}
      </Card>
      <Card title={L('more.notifications')}>
        <T>{L('more.notificationsStub')}</T>
        {push === 'on' ? <Banner tone="good" text={L('more.notificationsOn')} /> : <Btn kind="secondary" title={L('more.notificationsOff')} onPress={() => void registerPushStub().then((t) => setPush(t ? 'on' : 'off'))} />}
      </Card>
      <Btn kind="danger" title={L('c.signOut')} onPress={() => void signOut()} />
      {version ? <T small color={p.muted} style={{ textAlign: 'center' }}>{L('more.version', { v: version })}</T> : null}
    </Screen>
  );
}
