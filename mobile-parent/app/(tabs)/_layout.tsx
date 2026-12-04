import { Tabs } from 'expo-router';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { childName, initials } from '@autoed/shared/erp-portal';
import { useSession } from '../../src/session';
import { SchoolLogo, useTheme } from '../../src/ui';
import { TAP, type } from '../../src/lib/theme';

/** School-branded header (logo, name and colour come from core.organizations after login) with a child switcher. */
function Header() {
  const { brand, children, child, setChildId, L } = useSession();
  const top = useSafeAreaInsets().top;
  return (
    <View style={{ backgroundColor: brand.primary, paddingTop: top + 8, paddingBottom: 10, paddingHorizontal: 16, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
        <SchoolLogo size={40} />
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.4} style={[type.heading, { color: brand.onPrimary }]}>{brand.name}</Text>
          {brand.tagline ? <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={[type.caption, { color: brand.onPrimary, opacity: 0.85, fontWeight: '500' }]}>{brand.tagline}</Text> : null}
        </View>
      </View>
      {children.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" accessibilityLabel={L('c.child')} contentContainerStyle={{ gap: 8 }}>
          {children.map((c) => {
            const on = child?.id === c.id;
            const name = childName(c);
            return (
              <Pressable key={c.id} accessibilityRole="tab" accessibilityLabel={L('app.switchChild', { name })} accessibilityState={{ selected: on }} onPress={() => setChildId(c.id)}
                style={({ pressed }) => ({ minHeight: TAP, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 6, paddingRight: 14, borderRadius: TAP / 2, backgroundColor: on ? brand.onPrimary : 'transparent', borderWidth: 2, borderColor: brand.onPrimary, opacity: pressed ? 0.7 : 1 })}>
                <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? brand.primary : brand.onPrimary }}>
                  <Text maxFontSizeMultiplier={1.2} style={{ color: on ? brand.onPrimary : brand.primary, fontWeight: '800', fontSize: 13 }}>{initials(name)}</Text>
                </View>
                <Text maxFontSizeMultiplier={1.4} style={[type.small, { color: on ? brand.primary : brand.onPrimary, fontWeight: '700' }]}>{c.first_name}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

/** Tab icons as plain glyphs: no icon font to load, nothing to fail offline. */
const icon = (glyph: string) => ({ color }: { color: string }) => <Text importantForAccessibility="no" accessibilityElementsHidden style={{ color, fontSize: 22, lineHeight: 26 }}>{`${glyph}\uFE0E`}</Text>;

export default function TabsLayout() {
  const { L } = useSession();
  const p = useTheme();
  const bottom = useSafeAreaInsets().bottom;
  const hidden = { href: null } as const;
  return (
    <Tabs screenOptions={{
      header: () => <Header />,
      tabBarActiveTintColor: p.brandText, tabBarInactiveTintColor: p.muted,
      tabBarStyle: { backgroundColor: p.surface, borderTopColor: p.border, minHeight: 60 + bottom, paddingTop: 6, paddingBottom: Math.max(bottom, 6) },
      tabBarLabelStyle: { fontSize: 13, fontWeight: '600' }, tabBarAllowFontScaling: true,
      sceneStyle: { backgroundColor: p.bg },
    }}>
      <Tabs.Screen name="index" options={{ title: L('nav.home'), tabBarIcon: icon('⌂') }} />
      <Tabs.Screen name="fees" options={{ title: L('nav.fees'), tabBarIcon: icon('₹') }} />
      <Tabs.Screen name="academics" options={{ title: L('nav.academics'), tabBarIcon: icon('✎') }} />
      <Tabs.Screen name="messages" options={{ title: L('nav.messages'), tabBarIcon: icon('✉') }} />
      <Tabs.Screen name="more" options={{ title: L('nav.more'), tabBarIcon: icon('☰') }} />
      <Tabs.Screen name="attendance" options={hidden} />
      <Tabs.Screen name="homework" options={hidden} />
      <Tabs.Screen name="bus" options={hidden} />
      <Tabs.Screen name="requests" options={hidden} />
    </Tabs>
  );
}
