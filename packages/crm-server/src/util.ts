import crypto from "node:crypto";

/** API keys are stored only as a salted hash. */
export const hashKey = (key: string) => crypto.createHash("sha256").update((process.env.APP_SECRET ?? "autoed-dev-secret") + key).digest("hex");

/** Small RFC 4180 CSV parser: quoted fields, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** A channel key as people write it in a sentence. */
export const channelName = (c: string) => ({ whatsapp: "WhatsApp", sms: "SMS", email: "email", call: "call" } as Record<string, string>)[c] ?? c;

export const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Parent-facing links. In the unified web app the public pages live under /crm (decision 35); override with CRM_PUBLIC_PREFIX. */
export const publicUrl = (kind: "apply" | "pay" | "f", token: string) => `${process.env.APP_URL ?? ""}${process.env.CRM_PUBLIC_PREFIX ?? "/crm"}/${kind}/${token}`;

/**
 * The email-only dev sign-in (AUTH_PROVIDER=dev): never on a Vercel production deployment or where AUTOED_ENV=production
 * (same rule as @autoed/shared devAuthAllowed; docs/security-review.md SEC-01).
 */
export function devAuthAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.AUTH_PROVIDER === 'dev' && env.VERCEL_ENV !== 'production' && env.AUTOED_ENV !== 'production';
}

/**
 * A webhook target the server may call: https, a DNS name (not an IP literal), not localhost or an internal-looking name,
 * port 443/8443 (same rule as @autoed/shared isPublicHttpsUrl; SEC-10). Deliveries also use redirect: 'manual'.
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
  if (/^\[.*\]$/.test(h) || /^[0-9.]+$/.test(h) || /^0x/i.test(h)) return false;
  if (h === 'localhost' || /\.(localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(h)) return false;
  if (u.port && !['443', '8443'].includes(u.port)) return false;
  return true;
}
