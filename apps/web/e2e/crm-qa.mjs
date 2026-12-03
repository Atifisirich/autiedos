#!/usr/bin/env node
/**
 * CRM quality audit at phone (390 px) and desktop (1280 px) width, as each demo role. For every screen it reports:
 *   - page errors, console errors and any 4xx or 5xx answer of /api/crm (a 4xx a screen asks for on its own is a bug too)
 *   - sideways scrolling and content cut off by an overflow:hidden box
 *   - tap targets under 44 x 44 px at phone width (links inside running text are exempt, WCAG 2.5.5)
 *   - controls drawn over each other
 *   - text under WCAG AA contrast (4.5:1, 3:1 for large text) against the colour actually behind it
 *
 *   BASE_URL=http://localhost:3217 [OUT_DIR=/tmp/crm-qa] [STRICT=1] node e2e/crm-qa.mjs
 * Prints the offenders per screen; with STRICT=1 every finding fails the run, otherwise only errors and sideways scrolling do.
 */
import { BASE, finish, go, launch, ok, session, shot } from './crm-lib.mjs';

const STRICT = process.env.STRICT === '1';
const browser = await launch();

const audit = (phone) => {
  const out = { small: [], clipped: [], contrast: [], overlap: [], sideways: document.documentElement.scrollWidth > window.innerWidth + 1 };
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.right <= 0 || r.bottom <= -window.scrollY || r.left >= window.innerWidth + 2000) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[aria-hidden=true],.sr-only,dialog:not([open])') && !el.closest('details:not([open]) > :not(summary)');
  };
  const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.getAttribute('placeholder') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
  // tap targets
  if (phone) {
    for (const el of document.querySelectorAll('a[href],button,select,input:not([type=hidden]),textarea,summary,[role=button],[role=tab]')) {
      if (!vis(el)) continue;
      let r = el.getBoundingClientRect();
      if (el.matches('input[type=checkbox],input[type=radio]')) {
        const l = el.closest('label');
        if (l) r = l.getBoundingClientRect();
      }
      // links inside running text are exempt
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') {
        const p = el.parentElement;
        if (p && (p.textContent || '').trim().length > (el.textContent || '').trim().length + 3) continue;
      }
      if (r.height < 43.5 || r.width < 43.5) out.small.push(`${el.tagName.toLowerCase()} "${label(el)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }
  // controls drawn on top of each other (for example tabs squeezed together): the point in the middle of a control on
  // screen belongs to a different control
  const CTL = 'a[href],button,select,input:not([type=hidden]),textarea,summary';
  for (const el of document.querySelectorAll(`main :is(${CTL}), header :is(${CTL})`)) {
    if (!vis(el) || out.overlap.length >= 20) continue;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) continue;
    // inside a scrolling box but scrolled out of its view: not on screen
    let clipped = false;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (/(auto|scroll|hidden)/.test(cs.overflow + cs.overflowX + cs.overflowY)) {
        const b = a.getBoundingClientRect();
        if (x < b.left || x > b.right || y < b.top || y > b.bottom) clipped = true;
      }
    }
    if (clipped) continue;
    const hit = document.elementFromPoint(x, y);
    const other = hit && !el.contains(hit) && !hit.contains(el) ? hit.closest(CTL) : null;
    if (other && other !== el && !other.contains(el) && !el.contains(other)) out.overlap.push(`"${label(other)}" covers "${label(el)}"`);
  }
  // content cut off: an element wider than a box that hides overflow, and not deliberately truncated with an ellipsis
  for (const el of document.querySelectorAll('main *, header *, dialog[open] *')) {
    if (!vis(el)) continue;
    const cs = getComputedStyle(el);
    if ((cs.overflowX === 'hidden' || cs.overflow === 'hidden') && el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== 'ellipsis' && !el.matches('.sr-only'))
      out.clipped.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 3).join('.')} "${label(el)}" ${el.scrollWidth}>${el.clientWidth}`);
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth + 1 && !el.closest('[class*=overflow-x-auto],[class*=overflow-auto],[class*=overflow-x-scroll]') && el.children.length === 0)
      out.clipped.push(`${el.tagName.toLowerCase()} "${label(el)}" right edge ${Math.round(r.right)} > ${window.innerWidth}`);
  }
  // contrast
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => {
    const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const bgOf = (el) => {
    let layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = rgb(getComputedStyle(e).backgroundColor);
      if (getComputedStyle(e).backgroundImage !== 'none') return null; // gradient or image: skip
      if (c.length >= 3 && (c[3] ?? 1) > 0) {
        layers.push(c);
        if ((c[3] ?? 1) >= 1) break;
      }
    }
    let base = [255, 255, 255];
    for (const c of layers.reverse()) {
      const a = c[3] ?? 1;
      base = base.map((v, i) => v * (1 - a) + c[i] * a);
    }
    return base;
  };
  const seen = new Set();
  for (const el of document.querySelectorAll('main *, header *, aside *, dialog[open] *, body > div *')) {
    if (!vis(el) || el.closest('[disabled],:disabled')) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const cs = getComputedStyle(el);
    if (Number(cs.opacity) < 1) continue;
    const fg = rgb(cs.color);
    const bg = bgOf(el);
    if (!bg) continue;
    const a = fg[3] ?? 1;
    const f = fg.slice(0, 3).map((v, i) => v * a + bg[i] * (1 - a));
    const [l1, l2] = [lum(f), lum(bg)].sort((x, y) => y - x);
    const ratio = (l1 + 0.05) / (l2 + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) {
      const k = `${label(el)}|${cs.color}|${bg.join(',')}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.contrast.push(`"${label(el)}" ${ratio.toFixed(2)} (${cs.color} on rgb(${bg.map(Math.round).join(',')}))`);
      }
    }
  }
  return out;
};

const problems = [];
const totals = { small: 0, clipped: 0, contrast: 0, overlap: 0, sideways: 0, http: 0 };
async function look(page, path, name, width, http) {
  http.length = 0;
  await go(page, path);
  await page.waitForTimeout(500);
  const r = await page.evaluate(audit, width < 500);
  const tag = `${name} @${width}`;
  ok(`${tag}: no sideways scrolling`, !r.sideways);
  ok(`${tag}: no failed API calls`, http.length === 0, http.slice(0, 3).join(', '));
  for (const k of ['small', 'clipped', 'contrast', 'overlap']) {
    totals[k] += r[k].length;
    if (r[k].length) {
      if (STRICT) ok(`${tag}: ${k}`, false, r[k].slice(0, 6).join(' | '));
      else console.log(`NOTE  ${tag}: ${k} ${r[k].length}: ${r[k].slice(0, Number(process.env.LIST ?? 6)).join(' | ')}`);
    }
  }
  if (r.sideways) totals.sideways++;
  totals.http += http.length;
  if (process.env.SHOTS !== '0') await shot(page, `qa-${name}-${width}`);
}

async function signedIn(email, width) {
  const page = await session(browser, email, { width, height: width < 500 ? 844 : 800, problems });
  const http = [];
  page.on('response', (res) => {
    const u = res.url();
    if (u.includes('/api/crm/') && res.status() >= 400 && !u.includes('/auth/')) http.push(`${res.status()} ${new URL(u).pathname}`);
  });
  return { page, http };
}

try {
  const probe = await session(browser, 'admin@demo.test', { problems });
  const leads = await (await probe.request.get(`${BASE}/api/crm/leads?size=1&view=kanban`)).json();
  const first = leads.data[0];
  const hh = await (await probe.request.get(`${BASE}/api/crm/households/${first.household_id}?e=${first.id}`)).json();
  const applyPath = new URL(hh.publicApplyUrl, BASE).pathname;
  const apps = await (await probe.request.get(`${BASE}/api/crm/applications`)).json();
  await probe.context().close();
  const family = `/crm/households/${first.household_id}?e=${first.id}`;
  const app = apps.rows[0] ? `/crm/applications/${apps.rows[0].enquiry_id}` : null;

  const ROLES = {
    'admin@demo.test': [
      ['home', '/crm'], ['leads', '/crm/leads'], ['leads-cards', '/crm/leads?view=cards'], ['leads-kanban', '/crm/leads?view=kanban&phase=enquiry'], ['family', family],
      ['inbox', '/crm/inbox?f=all'], ['tasks', '/crm/tasks?who=team'], ['tasks-calendar', '/crm/tasks?view=calendar&who=team'], ['visits', '/crm/visits'], ['applications', '/crm/applications'],
      ...(app ? [['application', app]] : []), ['campaigns', '/crm/campaigns'], ['reports', '/crm/reports'], ['walkin', '/crm/walkin'], ['account', '/crm/account'], ['admin', '/crm/admin'],
      ...['org', 'users', 'roles', 'fields', 'pipeline', 'sources', 'routing', 'templates', 'forms', 'workflows', 'integrations', 'wallet', 'data', 'audit', 'help'].map((s) => [`admin-${s}`, `/crm/admin/${s}`]),
    ],
    'meera@demo.test': [['meera-home', '/crm'], ['meera-leads', '/crm/leads'], ['meera-reports', '/crm/reports'], ['meera-tasks', '/crm/tasks'], ['meera-inbox', '/crm/inbox']],
    'rahul@demo.test': [['rahul-home', '/crm'], ['rahul-leads', '/crm/leads?view=cards']],
    'desk@demo.test': [['desk-home', '/crm'], ['desk-walkin', '/crm/walkin'], ['desk-visits', '/crm/visits'], ['desk-leads', '/crm/leads']],
    'accounts@demo.test': [['accounts-home', '/crm'], ['accounts-applications', '/crm/applications'], ...(app ? [['accounts-application', app]] : [])],
  };
  for (const width of [390, 1280]) {
    for (const [email, list] of Object.entries(ROLES)) {
      const { page, http } = await signedIn(email, width);
      for (const [name, path] of list) await look(page, path, name, width, http);
      await page.context().close();
    }
    const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, deviceScaleFactor: 1 });
    const anon = await ctx.newPage();
    anon.on('pageerror', (e) => problems.push(`public: ${e.message.slice(0, 160)}`));
    const http = [];
    anon.on('response', (res) => res.url().includes('/api/crm/') && res.status() >= 400 && http.push(`${res.status()} ${new URL(res.url()).pathname}`));
    for (const [name, path] of [['public-form', '/crm/f/greenfield-enquiry'], ['public-apply', applyPath], ['login', '/crm/login']]) await look(anon, path, name, width, http);
    await ctx.close();
  }
  console.log(`\nTotals: ${JSON.stringify(totals)}`);
  ok('No page errors, console errors or server errors', problems.length === 0, problems.slice(0, 5).join(' | '));
} catch (e) {
  console.error('crashed:', String(e.stack ?? e).split('\n').slice(0, 8).join('\n'));
  ok('script ran to the end', false);
} finally {
  await browser.close();
  finish();
}
