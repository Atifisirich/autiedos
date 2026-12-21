import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type PressableProps, type TextInputProps, type TextStyle } from 'react-native';
import type { ReactNode } from 'react';
import { useSession } from './session';
import { errorText } from './lib/errors';

export const colors = { brand: '#1d4ed8', bg: '#f8fafc', card: '#ffffff', border: '#e2e8f0', text: '#0f172a', sub: '#64748b', red: '#b91c1c', green: '#15803d', amber: '#b45309', purple: '#7e22ce' };

/** Text that follows the "large text" preference. */
export function T({ children, style, bold, sub }: { children: ReactNode; style?: TextStyle; bold?: boolean; sub?: boolean }) {
  const { me } = useSession();
  const big = me?.staff.ui_prefs?.large_text;
  return <Text style={[{ color: sub ? colors.sub : colors.text, fontSize: big ? 19 : 15, fontWeight: bold ? '600' : '400' }, style]}>{children}</Text>;
}

export function Btn({ title, kind = 'primary', small, ...p }: PressableProps & { title: string; kind?: 'primary' | 'secondary' | 'danger'; small?: boolean }) {
  const bg = kind === 'primary' ? colors.brand : kind === 'danger' ? colors.red : '#fff';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} {...p} style={({ pressed }) => [s.btn, small && s.btnSmall, { backgroundColor: bg, borderColor: kind === 'secondary' ? colors.border : bg, opacity: pressed || p.disabled ? 0.6 : 1 }]}>
      <Text style={{ color: kind === 'secondary' ? colors.text : '#fff', fontWeight: '600', fontSize: small ? 14 : 15 }}>{title}</Text>
    </Pressable>
  );
}

/** Tap-to-select chip (pace, %, leave type, half day). */
export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={label} onPress={onPress} style={[s.chip, on && { backgroundColor: colors.brand, borderColor: colors.brand }]}>
      <Text style={{ color: on ? '#fff' : colors.text, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, ...p }: TextInputProps & { label: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ color: colors.sub, fontSize: 13 }}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor="#94a3b8" {...p} style={[s.input, p.multiline && { minHeight: 72, textAlignVertical: 'top', paddingTop: 10 }]} />
    </View>
  );
}

export function Card({ children, onPress, tone }: { children: ReactNode; onPress?: () => void; tone?: 'amber' | 'green' | 'red' }) {
  const border = tone === 'amber' ? '#fcd34d' : tone === 'green' ? '#86efac' : tone === 'red' ? '#fca5a5' : colors.border;
  const inner = <View style={[s.card, { borderColor: border }]}>{children}</View>;
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress}>{inner}</Pressable> : inner;
}

export function Loading() {
  return <ActivityIndicator style={{ margin: 24 }} color={colors.brand} />;
}

export function Pill({ text, tone = 'gray' }: { text: string; tone?: 'gray' | 'red' | 'green' | 'amber' | 'purple' }) {
  const c = { gray: '#475569', red: colors.red, green: colors.green, amber: colors.amber, purple: colors.purple }[tone];
  return <Text style={{ color: c, borderColor: c, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 1, fontSize: 12, alignSelf: 'flex-start' }}>{text}</Text>;
}

export function Banner({ text, tone = 'info' }: { text: string; tone?: 'info' | 'bad' | 'good' }) {
  const bg = tone === 'bad' ? '#fee2e2' : tone === 'good' ? '#dcfce7' : '#fef3c7';
  return <Text style={{ backgroundColor: bg, color: colors.text, padding: 10, borderRadius: 8, marginHorizontal: 12, marginVertical: 4 }}>{text}</Text>;
}

/** Error of a failed load or action, in the user's language. */
export function ErrorNote({ error }: { error: unknown }) {
  const { t } = useSession();
  return error ? <Banner tone="bad" text={errorText(t, error)} /> : null;
}

export function Heading({ children }: { children: ReactNode }) {
  return <T bold style={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 4, fontSize: 17 }}>{children}</T>;
}

export const s = StyleSheet.create({
  btn: { minHeight: 48, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginVertical: 4 },
  btnSmall: { minHeight: 40, paddingHorizontal: 12, marginVertical: 2 },
  chip: { minHeight: 40, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff', paddingHorizontal: 14, justifyContent: 'center' },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, minHeight: 48, paddingHorizontal: 12, backgroundColor: '#fff', fontSize: 16, color: colors.text },
  card: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 14, marginHorizontal: 12, marginVertical: 5, gap: 6 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
  screen: { flex: 1, backgroundColor: colors.bg },
});
