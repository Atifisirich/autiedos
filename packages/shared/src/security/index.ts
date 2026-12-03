/**
 * Small, dependency-free security helpers shared by the web app and the servers (docs/security-review.md).
 * Each one closes a finding of the pre-go-live review; keep them pure so they stay unit-tested.
 */

// ---------------------------------------------------------------- redirects (SEC-07)
/**
 * The `next` parameter of a login page, or null when it is not a same-site path. Rejects absolute URLs, protocol-relative
 * `//host`, the backslash forms browsers treat as `//host` (`/\host`, `\\host`), control characters and, optionally,
 * paths outside `prefix` or starting with one of `forbid`.
 */
export function safeNextPath(next: string | null | undefined, opts: { prefix?: string; forbid?: string[] } = {}): string | null {
  if (!next || next.length > 2000) return null;
  if (!next.startsWith('/')) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return null;
  if (next.startsWith('//')) return null;
  if (opts.prefix && !(next === opts.prefix || next.startsWith(opts.prefix + '/') || next.startsWith(opts.prefix + '?'))) return null;
  if (opts.forbid?.some((f) => next === f || next.startsWith(f + '/') || next.startsWith(f + '?'))) return null;
  return next;
}

// ---------------------------------------------------------------- CSRF (SEC-08)
/**
 * True when a state-changing request that is authenticated by the session cookie comes from another site. Requests that
 * carry their own bearer token (mobile apps, webhooks, server-to-server) are not affected. Uses the Origin header, and
 * Sec-Fetch-Site when a browser sends no Origin.
 */
export function isCrossSiteCookieWrite(r: { method: string; usesCookie: boolean; origin?: string | null; host?: string | null; secFetchSite?: string | null }): boolean {
  const m = r.method.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS' || !r.usesCookie) return false;
  if (r.origin && r.origin !== 'null') {
    let originHost: string;
    try {
      originHost = new URL(r.origin).host.toLowerCase();
    } catch {
      return true;
    }
    return !r.host || originHost !== r.host.toLowerCase();
  }
  if (r.origin === 'null') return true;
  return r.secFetchSite === 'cross-site';
}

// ---------------------------------------------------------------- CSV (SEC-09)
/**
 * One CSV cell: text that a spreadsheet would run as a formula (starts with = + - @, tab or CR) is prefixed with an
 * apostrophe; numbers stay numbers; quotes, commas and line breaks are quoted (RFC 4180).
 */
export function csvSafeCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (typeof v !== 'number' && typeof v !== 'bigint' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---------------------------------------------------------------- HTML (SEC-06)
export function escapeHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Fills `{{field}}` placeholders of an admin-written template; every value is HTML-escaped (names come from families). */
export function fillHtmlTemplate(template: string, fields: Record<string, unknown>): string {
  return String(template ?? '').replace(/\{\{(\w+)\}\}/g, (_, k: string) => escapeHtml(fields[k] ?? ''));
}

const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 's', 'small', 'sub', 'sup', 'span', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'blockquote', 'pre', 'code',
]);
const VOID_TAGS = new Set(['br', 'hr']);
/** Elements dropped together with everything inside them. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'svg', 'math', 'template', 'noscript', 'textarea', 'select', 'title', 'head', 'xmp', 'noembed', 'noframes', 'plaintext']);
const ALLOWED_ATTRS = new Set(['style', 'class', 'colspan', 'rowspan', 'align']);

function safeAttr(name: string, value: string): string | null {
  if (!ALLOWED_ATTRS.has(name)) return null;
  if (name === 'colspan' || name === 'rowspan') return /^\d{1,3}$/.test(value) ? value : null;
  if (name === 'align') return /^(left|right|center|justify)$/i.test(value) ? value : null;
  if (name === 'class') return /^[\w\s-]{0,200}$/.test(value) ? value : null;
  // style: plain declarations only (no url(), expression(), imports, escapes or script schemes)
  if (value.length > 500 || /url\s*\(|expression|javascript|vbscript|@import|\\|behavior|-moz-binding|[<>]/i.test(value)) return null;
  return value;
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|quot|amp|lt|gt|apos);?/gi, (_, e: string) => {
    const l = e.toLowerCase();
    if (l === 'quot') return '"';
    if (l === 'amp') return '&';
    if (l === 'lt') return '<';
    if (l === 'gt') return '>';
    if (l === 'apos') return "'";
    const n = l.startsWith('#x') ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  });
}

/**
 * Allow-list HTML sanitiser for documents rendered with dangerouslySetInnerHTML (certificates, letters). Keeps a small set
 * of formatting tags and harmless attributes, rebuilds every tag it keeps (so no attribute or tag can smuggle script), and
 * turns every other `<` into text. Not a general-purpose HTML parser: it is deliberately strict.
 */
export function sanitizeHtml(html: string): string {
  const src = String(html ?? '').replace(/<!--[\s\S]*?(-->|$)/g, '');
  let out = '';
  let i = 0;
  let dropUntil: string | null = null;
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/y;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    const text = lt === -1 ? src.slice(i) : src.slice(i, lt);
    if (!dropUntil) out += text.replace(/>/g, '&gt;');
    if (lt === -1) break;
    tagRe.lastIndex = lt;
    const m = tagRe.exec(src);
    if (!m) {
      if (!dropUntil) out += '&lt;';
      i = lt + 1;
      continue;
    }
    i = tagRe.lastIndex;
    const closing = m[1] === '/';
    const name = m[2]!.toLowerCase();
    if (dropUntil) {
      if (closing && name === dropUntil) dropUntil = null;
      continue;
    }
    if (DROP_WITH_CONTENT.has(name)) {
      if (!closing && m[4] !== '/') dropUntil = name;
      continue;
    }
    if (!ALLOWED_TAGS.has(name)) continue;
    if (closing) {
      if (!VOID_TAGS.has(name)) out += `</${name}>`;
      continue;
    }
    const attrs: string[] = [];
    const attrRe = /([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
    let a: RegExpExecArray | null;
    while ((a = attrRe.exec(m[3] ?? ''))) {
      const an = a[1]!.toLowerCase();
      const raw = a[2] ?? '';
      const val = decodeEntities(raw.startsWith('"') || raw.startsWith("'") ? raw.slice(1, -1) : raw);
      const ok = safeAttr(an, val);
      if (ok !== null) attrs.push(` ${an}="${escapeHtml(ok)}"`);
    }
    out += `<${name}${attrs.join('')}>`;
  }
  return out;
}

// ---------------------------------------------------------------- storage paths (SEC-02)
/**
 * True when a storage object path is a plain relative key: no `.` / `..` / empty segments, no backslashes, no percent
 * escapes (a URL parser would decode `%2e%2e` into `..`), no control characters. The prefix check `path.startsWith(org/)`
 * is only meaningful after this.
 */
export function isSafeStoragePath(path: string): boolean {
  if (typeof path !== 'string' || !path || path.length > 1024) return false;
  if (/[\\%?#\u0000-\u001f\u007f]/.test(path)) return false;
  if (path.startsWith('/')) return false;
  return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

// ---------------------------------------------------------------- dev sign-in (SEC-01)
/**
 * The email-only dev sign-in (AUTH_PROVIDER=dev) signs anyone in as any user. It is honoured only when asked for and never
 * on a Vercel production deployment or where AUTOED_ENV=production (staging previews use it on demo data; docs/staging.md).
 * Real client data must never be on a deployment where this returns true.
 */
export function devAuthAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.AUTH_PROVIDER === 'dev' && env.VERCEL_ENV !== 'production' && env.AUTOED_ENV !== 'production';
}

// ---------------------------------------------------------------- outbound URLs (SEC-10)
/**
 * A webhook target the server may call: https, a DNS name (not an IP literal), not localhost or an internal-looking name.
 * DNS can still point a public name at a private address; requests are also sent with redirect: 'manual'.
 */
export function isPublicHttpsUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!h || !h.includes('.')) return false;
  if (/^\[.*\]$/.test(h) || /^[0-9.]+$/.test(h) || /^0x/i.test(h)) return false; // IP literals (v4, v6, hex)
  if (h === 'localhost' || /\.(localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(h)) return false;
  if (u.port && !['443', '8443'].includes(u.port)) return false;
  return true;
}
