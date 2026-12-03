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
