import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isLang, makeT, type Action, type Lang, type PermissionModule, type SignInResult } from '@autoed/shared';
import { ApiError, get, loadToken, patch, post, setContext, setToken, setUnauthorizedHandler } from './api';
import { flush, startOutboxWatcher } from './outbox';
import { registerPush } from './push';
import { readJson, secure, writeJson } from './storage';

export interface Me {
  staff: { id: string; full_name: string; language: Lang; ui_prefs: { large_text?: boolean; simplified_home?: boolean }; is_teaching: boolean };
  org: { name: string };
  branch_id: string;
  branches: { id: string; name: string }[];
  permissions: Record<string, number>;
  modules: Record<string, boolean>;
  lang: Lang;
}

interface S {
  me: Me | null;
  ready: boolean;
  /** Signed in, but the school asks for a new password before anything else answers (403 password_change_required). */
  mustChangePassword: boolean;
  t: ReturnType<typeof makeT>;
  lang: Lang;
  can: (m: PermissionModule, a: Action, min?: number) => boolean;
  /** Module switched on for the school (missing = on, as on the server). */
  has: (module: string) => boolean;
  signIn: (r: Pick<SignInResult, 'token' | 'must_change_password'>) => Promise<void>;
  signOut: () => Promise<void>;
  setLang: (l: Lang) => Promise<void>;
  refresh: () => Promise<void>;
}
const Ctx = createContext<S | null>(null);
export const useSession = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error('SessionProvider missing');
  return v;
};

/**
 * Staff session: the server's own session token (POST /auth/password, /auth/otp/verify; Supabase Auth checks the
 * secret on the server), kept in the keychain. GET /me gives the staff profile, permissions and modules.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [mustChangePassword, setMustChange] = useState(false);
  const [lang, setLangState] = useState<Lang>('en');

  const refresh = useCallback(async () => {
    const { data } = await get<Me>('/me');
    setMe(data);
    setLangState(data.lang);
    setContext(data.branch_id, data.lang);
    void writeJson('me', data);
  }, []);

  const clear = useCallback(async () => {
    await secure.del('os_token');
    setToken(null);
    setMe(null);
    setMustChange(false);
  }, []);

  const signOut = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    await clear();
  }, [clear]);

  useEffect(() => {
    setUnauthorizedHandler(() => void clear());
    void readJson<string | null>('lang', null).then((l) => isLang(l) && setLangState(l));
    (async () => {
      if (await loadToken()) {
        try {
          await refresh();
          void registerPush();
          void flush();
        } catch (e) {
          if (e instanceof ApiError && e.code === 'password_change_required') setMustChange(true);
          else if (!(e instanceof ApiError)) {
            const cached = await readJson<Me | null>('me', null); // offline start
            if (cached) (setMe(cached), setLangState(cached.lang), setContext(cached.branch_id, cached.lang));
          }
        }
      }
      setReady(true);
    })();
    return startOutboxWatcher();
  }, [refresh, clear]);

  const value = useMemo<S>(
    () => ({
      me,
      ready,
      mustChangePassword,
      lang,
      t: makeT(lang),
      can: (m, a, min = 1) => (me?.permissions[`${m}.${a}`] ?? 0) >= min,
      has: (module) => me?.modules[module] !== false,
      signIn: async (r) => {
        await secure.set('os_token', r.token);
        setToken(r.token);
        if (r.must_change_password) return setMustChange(true);
        setMustChange(false);
        try {
          await refresh();
        } catch (e) {
          await clear(); // e.g. no OS product for this person: stay on the sign-in screen with the server's reason
          throw e;
        }
        void registerPush();
        void flush();
      },
      signOut,
      setLang: async (l) => {
        setLangState(l);
        void writeJson('lang', l);
        setContext(me?.branch_id ?? null, l);
        if (me) await patch('/me', { language: l }).catch(() => undefined); // saved on the server so the web app and push messages follow
      },
      refresh,
    }),
    [me, ready, mustChangePassword, lang, signOut, refresh, clear],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
