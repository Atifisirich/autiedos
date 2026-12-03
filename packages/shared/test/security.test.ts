/** Regression tests for docs/security-review.md (SEC-02, SEC-06..SEC-10). */
import { describe, expect, it } from 'vitest';
import { csvSafeCell, fillHtmlTemplate, isCrossSiteCookieWrite, isPublicHttpsUrl, isSafeStoragePath, safeNextPath, sanitizeHtml } from '../src/security';

describe('safeNextPath (SEC-07 open redirect)', () => {
  it('keeps same-site paths', () => {
    expect(safeNextPath('/erp/students?x=1')).toBe('/erp/students?x=1');
    expect(safeNextPath('/')).toBe('/');
  });
  it('refuses other sites, including the backslash forms browsers read as //host', () => {
    for (const bad of ['//evil.example', '/\\evil.example', '\\\\evil.example', '/\t/evil.example', 'https://evil.example', 'javascript:alert(1)', '', null, undefined]) {
      expect(safeNextPath(bad as string)).toBeNull();
    }
  });
  it('applies the prefix and forbidden paths', () => {
    expect(safeNextPath('/login?next=/x', { forbid: ['/login'] })).toBeNull();
    expect(safeNextPath('/loginx', { forbid: ['/login'] })).toBe('/loginx');
    expect(safeNextPath('/admin/clients', { prefix: '/admin' })).toBe('/admin/clients');
    expect(safeNextPath('/administrator', { prefix: '/admin' })).toBeNull();
  });
});

describe('isCrossSiteCookieWrite (SEC-08 CSRF)', () => {
  const base = { method: 'POST', usesCookie: true, host: 'app.autoed.in' };
  it('refuses a cookie POST from another origin, or a browser that says cross-site', () => {
    expect(isCrossSiteCookieWrite({ ...base, origin: 'https://evil.example' })).toBe(true);
    expect(isCrossSiteCookieWrite({ ...base, origin: 'null' })).toBe(true);
    expect(isCrossSiteCookieWrite({ ...base, origin: null, secFetchSite: 'cross-site' })).toBe(true);
  });
  it('allows same origin, reads, bearer callers and clients that send neither header', () => {
    expect(isCrossSiteCookieWrite({ ...base, origin: 'https://app.autoed.in' })).toBe(false);
    expect(isCrossSiteCookieWrite({ ...base, method: 'GET', origin: 'https://evil.example' })).toBe(false);
    expect(isCrossSiteCookieWrite({ ...base, usesCookie: false, origin: 'https://evil.example' })).toBe(false);
    expect(isCrossSiteCookieWrite({ ...base, origin: null, secFetchSite: 'same-origin' })).toBe(false);
    expect(isCrossSiteCookieWrite({ ...base, origin: null })).toBe(false);
  });
});

describe('csvSafeCell (SEC-09 formula injection)', () => {
  it('neutralises formulas in text but keeps numbers', () => {
    expect(csvSafeCell('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
    expect(csvSafeCell('+91 98')).toBe("'+91 98");
    expect(csvSafeCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvSafeCell(-500)).toBe('-500');
    expect(csvSafeCell('a,b')).toBe('"a,b"');
    expect(csvSafeCell(null)).toBe('');
  });
});

describe('fillHtmlTemplate and sanitizeHtml (SEC-06 stored XSS in issued documents)', () => {
  it('escapes values a family controls (a child or parent name from an admission form)', () => {
    const out = fillHtmlTemplate('<p>This is to certify that {{student_name}} ...</p>', { student_name: '<img src=x onerror=alert(1)>' });
    expect(out).toBe('<p>This is to certify that &lt;img src=x onerror=alert(1)&gt; ...</p>');
    expect(sanitizeHtml(out)).toBe(out);
  });
  it('removes the payloads the old regex let through', () => {
    const payloads = [
      '<svg/onload=alert(1)>',
      '<img src=x/onerror=alert(1)>',
      '<a href="jav&#x61;script:alert(1)">x</a>',
      '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
      '<p onclick="alert(1)" style="color:red">x</p>',
      '<scr<script>ipt>alert(1)</script>',
      '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
      '<p style="background:url(javascript:alert(1))">x</p>',
      '<div><!-- <script>alert(1)</script> --></div>',
      '<object data="data:text/html,<script>alert(1)</script>"></object>',
    ];
    for (const p of payloads) {
      const s = sanitizeHtml(p);
      expect(s, p).not.toMatch(/<(script|svg|img|iframe|a|object|math|style)\b/i);
      expect(s, p).not.toMatch(/<[^>]*\son\w+=/i);
      expect(s, p).not.toMatch(/javascript:|url\(/i);
    }
  });
  it('keeps the formatting a certificate template needs', () => {
    const t = '<h2 style="text-align:center">Bonafide certificate</h2><p>Name: <b>A</b><br>Class: <i>5</i></p><table><tr><td colspan="2" align="right">x</td></tr></table>';
    expect(sanitizeHtml(t)).toBe('<h2 style="text-align:center">Bonafide certificate</h2><p>Name: <b>A</b><br>Class: <i>5</i></p><table><tr><td colspan="2" align="right">x</td></tr></table>');
  });
});

describe('isSafeStoragePath (SEC-02 cross-org file access through ..)', () => {
  const org = '5f510f52-248e-4440-a778-ae68b4382444';
  it('accepts the paths the server generates', () => {
    expect(isSafeStoragePath(`${org}/tasks/2026-11/9a4e-list.pdf`)).toBe(true);
  });
  it('refuses traversal and encodings a URL parser would normalise', () => {
    for (const p of [`${org}/../1efc528e-33d5-41b2-9967-cc1e3f745327/x.pdf`, `${org}/%2e%2e/other/x.pdf`, `${org}/./x`, `${org}//x`, `${org}\\..\\x`, `/${org}/x`, `${org}/x?y`, '']) {
      expect(isSafeStoragePath(p), p).toBe(false);
    }
  });
});

describe('isPublicHttpsUrl (SEC-10 webhook SSRF)', () => {
  it('accepts a public https endpoint', () => {
    expect(isPublicHttpsUrl('https://hooks.example.com/autoed')).toBe(true);
  });
  it('refuses internal targets', () => {
    for (const u of ['http://hooks.example.com', 'https://127.0.0.1/x', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://localhost/x', 'https://db.internal/x', 'https://0x7f000001/', 'https://intranet/x', 'https://user:pw@hooks.example.com/', 'https://hooks.example.com:22/']) {
      expect(isPublicHttpsUrl(u), u).toBe(false);
    }
  });
});
