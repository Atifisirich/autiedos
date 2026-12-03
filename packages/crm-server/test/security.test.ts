/** docs/security-review.md SEC-01 (dev sign-in) and SEC-10 (webhook targets), CRM side. No database. */
import { describe, expect, it } from 'vitest';
import { devAuthAllowed, isPublicHttpsUrl } from '../src/util';

describe('SEC-01 devAuthAllowed', () => {
  it('only with AUTH_PROVIDER=dev and never on production', () => {
    expect(devAuthAllowed({ AUTH_PROVIDER: 'dev' })).toBe(true);
    expect(devAuthAllowed({ AUTH_PROVIDER: 'dev', VERCEL_ENV: 'preview' })).toBe(true);
    expect(devAuthAllowed({ AUTH_PROVIDER: 'dev', VERCEL_ENV: 'production' })).toBe(false);
    expect(devAuthAllowed({ AUTH_PROVIDER: 'dev', AUTOED_ENV: 'production' })).toBe(false);
    expect(devAuthAllowed({})).toBe(false);
  });
});

describe('SEC-10 isPublicHttpsUrl', () => {
  it('accepts public https and refuses internal targets', () => {
    expect(isPublicHttpsUrl('https://hooks.example.com/x')).toBe(true);
    for (const u of ['http://hooks.example.com', 'https://10.0.0.5/x', 'https://169.254.169.254/', 'https://[::1]/', 'https://localhost/', 'https://svc.internal/', 'https://hooks.example.com:5432/']) expect(isPublicHttpsUrl(u), u).toBe(false);
  });
});
