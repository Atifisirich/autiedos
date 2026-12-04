import Constants from 'expo-constants';

/** API base URL: EXPO_PUBLIC_API_BASE overrides app.json (so a staging build needs no code change). */
export const API_BASE: string = process.env.EXPO_PUBLIC_API_BASE ?? ((Constants.expoConfig?.extra as { apiBase?: string } | undefined)?.apiBase ?? 'http://localhost:3000/api/os');
/** E-mail-only demo sign-in (only answers where the server runs with AUTH_PROVIDER=dev). */
export const DEV_LOGIN = process.env.EXPO_PUBLIC_AUTH_PROVIDER === 'dev';
export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.0.0';
