import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cacheKey, loadBoot, pickChild, pickLanguage, resolveBranding, roleOfKind, type BootData, type Branding, type ChildRow, type PortalLang, type StringKey } from '@autoed/shared/erp-portal';
import type { Session } from '@supabase/supabase-js';
import { files, supabase } from './supabase';
import { keysOfUser, screenCache } from './lib/cache';
import { logoFromBranding } from './lib/home';
import { appLookup } from './lib/strings';

type LFn = (key: StringKey | (string & {}), params?: Record<string, string | number>) => string;
interface Ctx {
  ready: boolean; session: Session | null; boot: BootData | null; role: ReturnType<typeof roleOfKind>; brand: Branding;
  /** The school's logo (from its branding settings or its uploaded logo file), or null: the header then shows its initials. */
  logoUrl: string | null;
  children: ChildRow[]; child: ChildRow | null; setChildId: (id: string) => void; lang: PortalLang; setLang: (l: PortalLang) => void; L: LFn;
  /** The screens show a saved copy (the phone is offline or the school's server did not answer). */
  offline: boolean; signOut: () => Promise<void>;
}
const C = createContext<Ctx | null>(null);
export const useSession = (): Ctx => { const c = useContext(C); if (!c) throw new Error('outside SessionProvider'); return c; };

export function SessionProvider({ children: kids }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [boot, setBoot] = useState<BootData | null>(null);
  const [lang, setLangState] = useState<PortalLang>('en');
  const [childId, setChildIdState] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const uid = session?.user.id ?? null;

  useEffect(() => {
    void AsyncStorage.getItem('portal_lang').then((l) => setLangState(pickLanguage(l)));
    void supabase.auth.getSession().then(({ data }) => { setSession(data.session); if (!data.session) setReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => { setSession(s); if (!s) { setBoot(null); setReady(true); } });
    return () => data.subscription.unsubscribe();
  }, []);

  // after login: the school's name, logo and colours (core.organizations) and the children; the last answer is kept for offline starts
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    const cache = screenCache(files, uid);
    void (async () => {
      try {
        const fresh = await loadBoot(supabase, uid);
        if (!alive) return;
        setBoot(fresh); setOffline(false);
        if (fresh) await cache.write('boot', fresh);
      } catch {
        const saved = await cache.read<BootData>('boot');
        if (alive && saved) { setBoot(saved.data); setOffline(true); }
      } finally {
        if (alive) setReady(true);
      }
      const savedLogo = await cache.read<string | null>('logo');
      if (alive && savedLogo?.data) setLogoUrl(savedLogo.data);
      const savedChild = await AsyncStorage.getItem(`portal_child:${uid}`);
      if (alive) setChildIdState(savedChild);
    })();
    return () => { alive = false; };
  }, [uid]);

  // the logo: an https address in the branding settings, else a short-lived signed link to the uploaded file (only if RLS lets this login read it)
  const org = boot?.org ?? null;
  useEffect(() => {
    if (!uid || !org) return;
    let alive = true;
    void (async () => {
      const url = await resolveLogo(org);
      if (!alive || !url) return;
      setLogoUrl(url);
      await screenCache(files, uid).write('logo', url);
    })();
    return () => { alive = false; };
  }, [uid, org]);

  const kidsList = useMemo(() => boot?.children ?? [], [boot]);
  const child = useMemo(() => pickChild(kidsList, childId), [kidsList, childId]);
  const setChildId = useCallback((id: string) => { setChildIdState(id); if (uid) void AsyncStorage.setItem(`portal_child:${uid}`, id); }, [uid]);
  const setLang = useCallback((l: PortalLang) => { setLangState(l); void AsyncStorage.setItem('portal_lang', l); }, []);
  const signOut = useCallback(async () => {
    if (uid) { const all = await AsyncStorage.getAllKeys(); await AsyncStorage.multiRemove([...keysOfUser(uid, all), cacheKey(uid, 'boot'), `portal_child:${uid}`]); }
    setLogoUrl(null);
    await supabase.auth.signOut();
  }, [uid]);

  const value: Ctx = {
    ready, session, boot, role: roleOfKind(boot?.member.kind), brand: useMemo(() => resolveBranding(boot?.org), [boot]), logoUrl, children: kidsList, child, setChildId, lang, setLang,
    L: useMemo<LFn>(() => (key, params) => appLookup(lang, key, params), [lang]), offline, signOut,
  };
  return <C.Provider value={value}>{kids}</C.Provider>;
}

async function resolveLogo(org: NonNullable<BootData['org']>): Promise<string | null> {
  const direct = logoFromBranding(org.branding);
  if (direct) return direct;
  if (!org.logo_file_id) return null;
  try {
    const { data } = await supabase.schema('core').from('files').select('bucket, storage_path').eq('id', org.logo_file_id).maybeSingle();
    const f = data as { bucket: string; storage_path: string } | null;
    if (!f) return null;
    const { data: signed } = await supabase.storage.from(f.bucket).createSignedUrl(f.storage_path, 7 * 86400);
    return signed?.signedUrl ?? null;
  } catch {
    return null;
  }
}
