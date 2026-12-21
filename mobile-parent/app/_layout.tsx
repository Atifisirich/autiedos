import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SessionProvider, useSession } from '../src/session';
import { Splash, useTheme } from '../src/ui';

function Gate() {
  const { ready, session, role, boot, brand } = useSession();
  const seg = useSegments();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    const inSignin = seg[0] === 'signin';
    if (!session && !inSignin) router.replace('/signin');
    if (session && inSignin && boot) router.replace('/(tabs)');
  }, [ready, session, boot, role, seg, router]);
  const p = useTheme();
  // inside the tabs the status bar sits on the school-coloured header; elsewhere it follows light/dark mode
  const inTabs = seg[0] === '(tabs)';
  const bar = inTabs ? (brand.onPrimary === '#ffffff' ? 'light' : 'dark') : p.scheme === 'dark' ? 'light' : 'dark';
  return (
    <>
      <StatusBar style={bar} />
      {ready ? <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.bg } }} /> : <Splash />}
    </>
  );
}

export default function Root() {
  return (
    <SessionProvider>
      <Gate />
    </SessionProvider>
  );
}
