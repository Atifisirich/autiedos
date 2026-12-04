import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SessionProvider, useSession } from '../src/session';
import { Loading } from '../src/ui';

function Gate() {
  const { me, ready, mustChangePassword, t } = useSession();
  const segments = useSegments();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    const at = segments[0];
    if (mustChangePassword) {
      if (at !== 'password') router.replace('/password');
    } else if (!me && at !== 'login') router.replace('/login');
    else if (me && (at === 'login' || at === 'password')) router.replace('/(tabs)');
  }, [me, ready, mustChangePassword, segments, router]);
  if (!ready) return <Loading />;
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="plan/[id]" options={{ headerShown: true, title: t('plans.plan') }} />
      <Stack.Screen name="reflect" options={{ headerShown: true, title: t('lesson2.reflect.title') }} />
      <Stack.Screen name="attendance/[section]" options={{ headerShown: true, title: t('studentAtt.mark') }} />
      <Stack.Screen name="tasks" options={{ headerShown: true, title: t('nav.tasks') }} />
    </Stack>
  );
}

export default function Root() {
  return (
    <SessionProvider>
      <StatusBar style="auto" />
      <Gate />
    </SessionProvider>
  );
}
