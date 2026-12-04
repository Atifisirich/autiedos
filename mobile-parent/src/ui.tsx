import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme, type TextInputProps, type TextStyle, type StyleProp, type ViewStyle } from 'react-native';
import { useMemo, useState, type ReactNode } from 'react';
import { fmtDate, fmtTime, initials } from '@autoed/shared/erp-portal';
import { useSession } from './session';
import { palette, TAP, toneColour, type, type Palette, type Tone } from './lib/theme';

/** Colours of the current light/dark mode with the school's colour (decision 46). */
export function useTheme(): Palette {
  const { brand } = useSession();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return useMemo(() => palette(scheme, brand), [scheme, brand]);
}

type Variant = keyof typeof type;
export function T({ children, bold, small, color, style, variant, lines, tone, a11yRole }: {
  children: ReactNode; bold?: boolean; small?: boolean; color?: string; style?: StyleProp<TextStyle>; variant?: Variant; lines?: number; tone?: Tone; a11yRole?: 'header' | 'text';
}) {
  const p = useTheme();
  const v = type[variant ?? (small ? 'small' : 'body')];
  return (
    <Text accessibilityRole={a11yRole} numberOfLines={lines} maxFontSizeMultiplier={variant === 'display' || variant === 'title' ? 1.6 : 2.2}
      style={[v, { color: color ?? (tone ? toneColour(p, tone) : p.text) }, bold ? { fontWeight: '700' } : null, style]}>{children}</Text>
  );
}

/** Filled with the school's colour; every button is at least 48 high and names itself to screen readers. */
export function Btn({ title, onPress, disabled, busy, kind = 'primary', hint, label }: {
  title: string; onPress: () => void; disabled?: boolean; busy?: boolean; kind?: 'primary' | 'secondary' | 'danger'; hint?: string; label?: string;
}) {
  const p = useTheme();
  const bg = kind === 'primary' ? p.primary : kind === 'danger' ? p.bad : 'transparent';
  const fg = kind === 'primary' ? p.onPrimary : kind === 'danger' ? (p.scheme === 'dark' ? '#1f0a0a' : '#ffffff') : p.brandText;
  const off = !!disabled || !!busy;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label ?? title} accessibilityHint={hint} accessibilityState={{ disabled: off, busy: !!busy }} disabled={off} onPress={onPress}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, borderColor: kind === 'secondary' ? p.brandText : bg, opacity: off ? 0.5 : pressed ? 0.75 : 1 }]}>
      {busy ? <ActivityIndicator color={fg} /> : <Text maxFontSizeMultiplier={1.8} style={[type.heading, { color: fg, textAlign: 'center' }]}>{title}</Text>}
    </Pressable>
  );
}

/** A link-style action (e.g. "See all") with a full 48 tap area. */
export function LinkBtn({ title, onPress, label }: { title: string; onPress: () => void; label?: string }) {
  const p = useTheme();
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={label ?? title} onPress={onPress} hitSlop={8}
      style={({ pressed }) => ({ minHeight: TAP, minWidth: TAP, justifyContent: 'center', paddingHorizontal: 4, opacity: pressed ? 0.6 : 1 })}>
      <Text maxFontSizeMultiplier={1.8} style={[type.caption, { color: p.brandText, fontSize: 15 }]}>{title} ›</Text>
    </Pressable>
  );
}

export function Card({ title, children, action, accent, style }: { title?: string; children: ReactNode; action?: { title: string; onPress: () => void; label?: string }; accent?: string; style?: StyleProp<ViewStyle> }) {
  const p = useTheme();
  return (
    <View style={[s.card, { backgroundColor: p.surface, borderColor: p.border }, accent ? { borderLeftWidth: 5, borderLeftColor: accent } : null, style]}>
      {title || action ? (
        <View style={[s.row, { minHeight: action ? TAP : undefined }]}>
          {title ? <T variant="heading" a11yRole="header" style={{ flex: 1 }}>{title}</T> : <View />}
          {action ? <LinkBtn {...action} /> : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Field({ label, ...p }: TextInputProps & { label: string }) {
  const th = useTheme();
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <T bold small>{label}</T>
      <TextInput accessibilityLabel={label} placeholderTextColor={th.muted} {...p}
        onFocus={(e) => { setFocus(true); p.onFocus?.(e); }} onBlur={(e) => { setFocus(false); p.onBlur?.(e); }}
        style={[s.input, type.body, { color: th.text, backgroundColor: th.surfaceAlt, borderColor: focus ? th.brandText : th.border }, p.multiline ? { minHeight: 96, textAlignVertical: 'top', paddingTop: 12 } : null]} />
    </View>
  );
}

export function Banner({ text, tone = 'info' }: { text: string; tone?: 'info' | 'warn' | 'bad' | 'good' }) {
  const p = useTheme();
  return (
    <View accessibilityLiveRegion="polite" accessibilityRole={tone === 'bad' ? 'alert' : undefined} style={[s.banner, { backgroundColor: p.bannerBg[tone], borderLeftColor: p[tone] }]}>
      <T small color={p.text}>{text}</T>
    </View>
  );
}

/** A small coloured label (status of a day, a fee, a homework). */
export function Pill({ text, tone = 'info' }: { text: string; tone?: Tone }) {
  const p = useTheme();
  const c = toneColour(p, tone);
  const bg = tone === 'none' ? p.surfaceAlt : p.bannerBg[tone];
  return <View style={{ alignSelf: 'flex-start', backgroundColor: bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}><Text maxFontSizeMultiplier={1.8} style={[type.caption, { color: c }]}>{text}</Text></View>;
}

/** A label/value line. */
export function Row({ left, right, sub: subText, onPress, label }: { left: ReactNode; right?: ReactNode; sub?: ReactNode; onPress?: () => void; label?: string }) {
  const p = useTheme();
  const body = (
    <>
      <View style={{ flex: 1, gap: 2 }}>{typeof left === 'string' ? <T>{left}</T> : left}{typeof subText === 'string' ? <T small color={p.sub}>{subText}</T> : subText}</View>
      {right !== undefined ? (typeof right === 'string' ? <T bold>{right}</T> : right) : null}
    </>
  );
  return onPress
    ? <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.row, { minHeight: TAP, opacity: pressed ? 0.6 : 1 }]}>{body}</Pressable>
    : <View accessible={!!label} accessibilityLabel={label} style={[s.row, { minHeight: 44 }]}>{body}</View>;
}

export const Divider = () => { const p = useTheme(); return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: p.border }} />; };

/** The school's logo, or its initials on the school's colour when there is no logo or it cannot be loaded (offline). */
export function SchoolLogo({ size = 40, ring }: { size?: number; ring?: boolean }) {
  const { brand, logoUrl, L } = useSession();
  const [failed, setFailed] = useState<string | null>(null);
  const label = L('app.logo', { name: brand.name });
  const box = { width: size, height: size, borderRadius: size / 4 } as const;
  if (logoUrl && failed !== logoUrl) {
    return <Image accessibilityRole="image" accessibilityLabel={label} source={{ uri: logoUrl }} resizeMode="contain" onError={() => setFailed(logoUrl)} style={[box, { backgroundColor: '#ffffff' }, ring ? { borderWidth: 2, borderColor: brand.onPrimary } : null]} />;
  }
  return (
    <View accessibilityRole="image" accessibilityLabel={label} style={[box, { alignItems: 'center', justifyContent: 'center', backgroundColor: brand.onPrimary }]}>
      <Text maxFontSizeMultiplier={1.2} style={{ color: brand.primary, fontWeight: '800', fontSize: size * 0.4 }}>{initials(brand.name)}</Text>
    </View>
  );
}

export function Screen({ title, sub: subtitle, children, onRefresh, savedAt }: { title: string; sub?: string; children: ReactNode; onRefresh?: () => Promise<unknown>; savedAt?: number | null }) {
  const { L, lang, offline } = useSession();
  const p = useTheme();
  const [spin, setSpin] = useState(false);
  const when = savedAt ? `${fmtDate(new Date(savedAt).toISOString(), lang)} ${fmtTime(new Date(savedAt).toISOString(), lang)}` : '';
  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }} keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={spin} onRefresh={() => { setSpin(true); void onRefresh().finally(() => setSpin(false)); }} tintColor={p.brandText} colors={[p.primary]} progressBackgroundColor={p.surface} /> : undefined}>
      <View style={{ gap: 2 }}>
        <T variant="title" a11yRole="header">{title}</T>
        {subtitle ? <T color={p.sub}>{subtitle}</T> : null}
      </View>
      {(savedAt || offline) ? <Banner tone="warn" text={L('c.offline', { when })} /> : null}
      {children}
    </ScrollView>
  );
}

/** Placeholder cards while the first answer is on its way (only shown when there is no saved copy). */
export function Loading({ cards = 3 }: { cards?: number }) {
  const { L } = useSession();
  const p = useTheme();
  return (
    <View accessible accessibilityLabel={L('c.loading')} accessibilityState={{ busy: true }} style={{ gap: 14 }}>
      {Array.from({ length: cards }, (_, i) => (
        <View key={i} style={[s.card, { backgroundColor: p.surface, borderColor: p.border }]}>
          <View style={{ height: 18, width: '45%', borderRadius: 6, backgroundColor: p.surfaceAlt }} />
          <View style={{ height: 14, width: '80%', borderRadius: 6, backgroundColor: p.surfaceAlt }} />
          <View style={{ height: 14, width: '60%', borderRadius: 6, backgroundColor: p.surfaceAlt }} />
        </View>
      ))}
      <ActivityIndicator color={p.brandText} />
    </View>
  );
}

/** Full-screen spinner for app start. */
export function Splash() {
  const p = useTheme();
  const { L } = useSession();
  return <View accessible accessibilityLabel={L('c.loading')} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: p.bg }}><ActivityIndicator size="large" color={p.brandText} /></View>;
}

export function Failed({ retry }: { retry: () => void }) {
  const { L } = useSession();
  return <Card><Banner tone="bad" text={L('c.error')} /><Btn kind="secondary" title={L('c.retry')} onPress={retry} /></Card>;
}

/** An empty list: a short line in a calm colour, never a blank area. */
export function Empty({ text }: { text: string }) {
  const p = useTheme();
  return <View style={{ paddingVertical: 8 }}><T color={p.sub}>{text}</T></View>;
}

export const s = StyleSheet.create({
  btn: { minHeight: TAP, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 10, marginVertical: 4 },
  card: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 8 },
  input: { minHeight: TAP + 4, borderWidth: 2, borderRadius: 12, paddingHorizontal: 14 },
  banner: { borderRadius: 12, padding: 12, borderLeftWidth: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
});
