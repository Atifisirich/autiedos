/**
 * Plain words for a plan preview. The server sends i18n keys with values taken from the plan's settings, and those
 * values are configuration keys (role keys such as academic_coordinator, event keys such as absence.extended, channel
 * keys such as inapp, form field keys such as exam_week). A principal should read "Academic Coordinator", "In-app" and
 * "During exam week" instead. Role names come from the school's roles (preview.role_names); the rest is translated or,
 * as a last resort, made readable ("exam_week" -> "exam week").
 */
import type { makeT } from '@autoed/shared';
import type { Changeset, Line, OpView } from './types';

type T = ReturnType<typeof makeT>;

const CHANNELS = new Set(['inapp', 'push', 'whatsapp', 'email', 'sms']);
const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/;
const EVENT = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_.]*$/;

function readable(key: string): string {
  const s = key.replace(/__+/g, ' · ').replace(/[._]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Form field key -> its label, from the plan's own settings (approval types, registers). */
function fieldLabels(cs: Changeset): Record<string, string> {
  const out: Record<string, string> = {};
  for (const op of cs.plan.ops as { settings?: { fields?: { key?: string; label?: string }[] } }[]) {
    for (const f of op?.settings?.fields ?? []) if (f?.key && f.label) out[f.key] = f.label;
  }
  return out;
}

export function makeHumanizer(cs: Changeset, t: T) {
  const roles = cs.preview.role_names ?? {};
  const fields = fieldLabels(cs);
  const tr = (key: string, fallback: string) => {
    const v = t(key);
    return v === key ? fallback : v;
  };
  const role = (k: string) => roles[k] ?? (SNAKE.test(k) ? readable(k) : k.charAt(0).toUpperCase() + k.slice(1));
  const event = (k: string) => tr(`event.${k}`, readable(k));

  /** One value of a preview line. */
  const value = (name: string, v: string | number): string | number => {
    if (typeof v !== 'string') return v;
    if (name === 'who' || name === 'role') {
      if (v === 'manager') return t('designer.who.manager');
      if (v === 'applicant') return t('designer.who.applicant');
      return role(v);
    }
    if (name === 'roles') return v === 'the people concerned' ? t('designer.who.concerned') : v.split(/,\s*/).map(role).join(', ');
    if (name === 'channels') return v.split(/,\s*/).map((c) => (CHANNELS.has(c) ? tr(`channel.${c}`, c) : c)).join(', ');
    if (name === 'event') return event(v);
    if (name === 'chain') return v.split(' → ').map((r) => (r === 'manager' ? t('designer.who.manager') : role(r))).join(' → ');
    if (name === 'field') return fields[v] ?? readable(v);
    if (name === 'verify' && (v === 'yes' || v === 'no')) return t(v === 'yes' ? 'common.yes' : 'common.no');
    if (roles[v]) return roles[v]!;
    if (EVENT.test(v) && !v.includes(' ')) return event(v);
    if (SNAKE.test(v)) return readable(v);
    return v;
  };

  /** Free text written by the AI (summary, reasons): role keys and other snake_case words become plain words. */
  const text = (s: string) =>
    s.replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\b[a-z]+:[a-z][a-z0-9_]*\b/g, (w) => roles[w] ?? (w.includes(':') ? w : readable(w).toLowerCase()));

  const line = (l: Line): string => {
    const vars = Object.fromEntries(Object.entries(l.vars ?? {}).map(([k, v]) => [k, value(k, v)]));
    if (l.messageKey === 'designer.preview.approval.task' && Number(l.vars?.days) === 0) return t('designer.preview.approval.taskNow', vars);
    return t(l.messageKey, vars);
  };

  /** Title of an op: the block's translated name, and a readable name for items whose name is their key. */
  const title = (o: OpView): string => {
    const vars: Record<string, string | number> = { ...(o.title.vars ?? {}), what: tr(`designer.block.${o.block}.title`, String(o.title.vars?.what ?? '')) };
    const name = String(vars.name ?? '');
    if (o.block === 'os.notification_rule' && name.includes('__')) {
      const [ev, audience] = name.split('__');
      vars.name = `${event(ev!)} (${tr(`designer.audience.${audience}`, audience!)})`;
    } else if (SNAKE.test(name) || EVENT.test(name)) vars.name = value('name', name);
    return t(o.title.messageKey, vars);
  };

  return { line, title, text, role };
}

/** snake_case words in free text (a stored plan summary) as plain words, when no role names are at hand. */
export const plainWords = (s: string) => s.replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, (w) => w.replace(/_+/g, ' '));
