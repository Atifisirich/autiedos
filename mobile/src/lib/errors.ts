/** Turns a failed request into a message key: the server's error code when the catalogue has it, else a generic one. */
type T = (key: string, vars?: Record<string, string | number>) => string;

export function errorText(t: T, e: unknown): string {
  const code = e && typeof e === 'object' && 'status' in e && 'code' in e ? String((e as { code: unknown }).code) : null;
  if (!code) return t('staffApp.network'); // fetch threw: no network or the server did not answer
  const safe = code.replace(/[^a-z0-9_]/gi, '_');
  for (const key of [`error.${safe}`, `shell.error.${safe}`]) {
    const msg = t(key);
    if (msg !== key) return msg;
  }
  return t('error.generic');
}
