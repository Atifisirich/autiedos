/**
 * Regression tests for docs/security-review.md, server side: dev sign-in never on production (SEC-01), storage paths that
 * fetch() would normalise into another org (SEC-02), constant-time cron secret (SEC-15).
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { dispatch, cronAuthorized } from '../src/api';
import { closePool } from '../src/db';
import { downloadUrl } from '../src/services/platform';
import { signedDownloadUrl, signedUploadUrl } from '../src/adapters/channels';
import type { Ctx } from '../src/core';

afterAll(async () => {
  await closePool();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const devLogin = (email: string) =>
  dispatch({ method: 'POST', path: '/auth/dev-login', query: {}, headers: { 'user-agent': 'vitest' }, body: { email }, ip: '10.77.0.1' });

describe('SEC-01 the email-only dev sign-in is off on production deployments', () => {
  it('works locally (AUTH_PROVIDER=dev)', async () => {
    const r = await devLogin('principal@demo.school');
    expect(r.status).toBe(200);
  });
  it('is refused on a Vercel production deployment even when AUTH_PROVIDER=dev is set by mistake', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    const r = await devLogin('principal@demo.school');
    expect(r.status).toBe(401);
    expect(r.setSession).toBeUndefined();
  });
  it('is refused where AUTOED_ENV=production', async () => {
    vi.stubEnv('AUTOED_ENV', 'production');
    expect((await devLogin('principal@demo.school')).status).toBe(401);
  });
});

describe('SEC-02 storage paths cannot climb into another organisation', () => {
  const orgA = '5f510f52-248e-4440-a778-ae68b4382444';
  const orgB = '1efc528e-33d5-41b2-9967-cc1e3f745327';
  const ctx = { orgId: orgA, staffId: 'staff-1', perms: new Map<string, number>() } as unknown as Ctx;

  it('a path that passes the org prefix check but climbs out is refused before Supabase is asked to sign it', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ signedURL: '/object/sign/x' })));
    vi.stubGlobal('fetch', fetchSpy);
    for (const p of [`${orgA}/../${orgB}/tasks/x.pdf`, `${orgA}/%2e%2e/${orgB}/x.pdf`, `${orgA}/tasks/..`]) {
      await expect(downloadUrl(ctx, p), p).rejects.toThrow();
    }
    await expect(signedDownloadUrl(`${orgA}/../${orgB}/x.pdf`)).rejects.toThrow('bad_path');
    await expect(signedUploadUrl(`${orgA}/../${orgB}/x.pdf`)).rejects.toThrow('bad_path');
    expect(fetchSpy).not.toHaveBeenCalled();
    // a normal path is still signed
    await downloadUrl(ctx, `${orgA}/tasks/2026-11/a-list.pdf`);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String((fetchSpy.mock.calls[0] as unknown[])[0])).toContain(`/os-files/${orgA}/tasks/2026-11/a-list.pdf`);
  });
});

describe('SEC-15 cron secret', () => {
  it('needs the exact bearer secret and refuses when none is configured', () => {
    vi.stubEnv('CRON_SECRET', '');
    expect(cronAuthorized('Bearer ')).toBe(false);
    vi.stubEnv('CRON_SECRET', 's3cret-value');
    expect(cronAuthorized('Bearer s3cret-value')).toBe(true);
    expect(cronAuthorized('Bearer s3cret-valuX')).toBe(false);
    expect(cronAuthorized(undefined)).toBe(false);
  });
});
