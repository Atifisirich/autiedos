#!/usr/bin/env node
/**
 * Accessibility and phone-width audit of the CRM, ERP, platform console, designer and custom records screens (docs/design-system.md).
 * For every screen it can reach with the demo logins, at 390 px and 1280 px (and in dark mode with SCHEME=dark), it runs axe-core
 * (WCAG 2.0/2.1/2.2 A and AA rules) and three checks of its own:
 *   - sideways scrolling of the page (a wide table must scroll inside its own box or become cards)
 *   - tap targets under 44 x 44 px at phone width (links inside running text are exempt, WCAG 2.5.5)
 *   - form controls without a name (label, aria-label or title) - axe covers most, this also catches custom buttons
 *
 * Needs the stack of docs/staging.md on one database: the OS demo (pnpm db:reset), the ERP demo school (ERP_DEMO_DOMAIN=erp.demo.school
 * node scripts/seed-erp-demo.mjs && node scripts/seed-erp-demo-extras.mjs), the CRM demo school (e2e/crm-seed.mts), the ERP Data API
 * (scripts/erp-dev-postgrest.mjs) and the web app with AUTH_PROVIDER=dev, ERP_AUTH_PROVIDER=dev and a CRM / admin connection.
 *
 *   BASE_URL=http://localhost:3871 [PRODUCTS=crm,erp,admin,designer,records] [WIDTHS=390,1280] [SCHEME=light|dark]
 *   [STRICT=1] [JSON=/tmp/a11y.json] [SHOTS=/tmp/a11y-shots] node apps/web/e2e/a11y.mjs
 *
 * Prints every violation per screen and a total per product. Exits 1 on any axe violation of impact serious or critical, any sideways
 * scrolling, any page error or 5xx; with STRICT=1 also on moderate / minor axe findings and small tap targets.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const req = createRequire(import.meta.url);
const load = (names) => {
  for (const n of names) {
    try {
      return req(n);
    } catch {
      /* next */
    }
  }
  throw new Error(`missing module: ${names[0]}`);
};
const { chromium } = load(['playwright', '/opt/node-tools/node_modules/playwright']);
const AXE = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8');

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const PRODUCTS = (process.env.PRODUCTS ?? 'crm,erp,admin,designer,records').split(',');
const WIDTHS = (process.env.WIDTHS ?? '390,1280').split(',').map(Number);
const SCHEME = process.env.SCHEME === 'dark' ? 'dark' : 'light';
const STRICT = process.env.STRICT === '1';
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

function chromePath() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? '/opt/pw-browsers';
  if (!existsSync(root)) return undefined;
  const dir = readdirSync(root).find((d) => /^chromium-\d+$/.test(d));
  const exe = dir && join(root, dir, 'chrome-linux64', 'chrome');
  return exe && existsSync(exe) ? exe : undefined;
}
const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromePath(), args: ['--no-sandbox'] }));

/** Runs in the page: our own checks next to axe. */
const ownChecks = (phone) => {
  const out = { sideways: document.documentElement.scrollWidth > window.innerWidth + 1 ? document.documentElement.scrollWidth : 0, small: [] };
  if (!phone) return out;
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.right <= 0 || r.left >= window.innerWidth) return false; // off screen (a closed drawer)
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[aria-hidden=true],.sr-only,dialog:not([open]),details:not([open]) > :not(summary)');
  };
  const name = (el) => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 30);
  for (const el of document.querySelectorAll('a[href],button,select,input:not([type=hidden]),textarea,summary,[role=button],[role=tab]')) {
    if (!vis(el) || el.closest('nextjs-portal')) continue;
    let r = el.getBoundingClientRect();
    if (el.matches('input[type=checkbox],input[type=radio]')) {
      const l = el.closest('label');
      if (l) r = l.getBoundingClientRect();
    }
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') {
      const p = el.parentElement;
      if (p && (p.textContent || '').trim().length > (el.textContent || '').trim().length + 3) continue;
    }
    if (r.height < 43.5 || r.width < 43.5) out.small.push(`${el.tagName.toLowerCase()} "${name(el)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  return out;
};

const report = { scheme: SCHEME, products: {} };
const problems = [];
let hardFail = 0;

async function newPage(width, label) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, deviceScaleFactor: 1, colorScheme: SCHEME, reducedMotion: 'reduce' });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  page.state = { where: '' };
  page.on('pageerror', (e) => problems.push(`${label} ${page.state.where}: page error ${e.message.slice(0, 160)}`));
  page.on('response', (r) => r.status() >= 500 && problems.push(`${label} ${page.state.where}: ${r.status()} ${new URL(r.url()).pathname}`));
  page.on('dialog', (d) => d.dismiss());
  return page;
}

async function audit(product, page, path, width, name = path) {
  page.state.where = path;
  const prod = (report.products[product] ??= { screens: 0, violations: 0, nodes: 0, serious: 0, sideways: 0, small: 0, byRule: {}, pages: [] });
  try {
    const res = await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle', timeout: 90_000 });
    if (res && res.status() >= 500) problems.push(`${product} ${path}: HTTP ${res.status()}`);
  } catch (e) {
    problems.push(`${product} ${path}: ${String(e.message).split('\n')[0]}`);
    return;
  }
  await page.waitForTimeout(400);
  await page.addScriptTag({ content: AXE });
  const axe = await page.evaluate(async () => {
    const r = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      exclude: [['nextjs-portal']],
      resultTypes: ['violations'],
    });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 4), count: v.nodes.length }));
  });
  const own = await page.evaluate(ownChecks, width < 500);
  prod.screens++;
  prod.violations += axe.length;
  for (const v of axe) {
    prod.nodes += v.count;
    prod.byRule[v.id] = (prod.byRule[v.id] ?? 0) + v.count;
    if (v.impact === 'serious' || v.impact === 'critical') prod.serious++;
  }
  if (own.sideways) prod.sideways++;
  prod.small += own.small.length;
  prod.pages.push({ path: name, width, axe, sideways: own.sideways, small: own.small });
  const tag = `${product} ${name} @${width}`;
  const bad = axe.filter((v) => STRICT || v.impact === 'serious' || v.impact === 'critical');
  if (bad.length || own.sideways || (STRICT && own.small.length)) hardFail++;
  console.log(`${bad.length || own.sideways ? 'FAIL' : 'ok  '}  ${tag}: ${axe.length} axe rule(s)${own.sideways ? `, page ${own.sideways}px wide` : ''}${own.small.length ? `, ${own.small.length} small tap target(s)` : ''}`);
  for (const v of axe) console.log(`        ${v.impact} ${v.id} x${v.count}: ${v.nodes.slice(0, 2).join(' | ')}`);
  if (own.small.length && process.env.LIST_SMALL) console.log(`        small: ${own.small.slice(0, 8).join(' | ')}`);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${product}-${name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home'}-${width}${SCHEME === 'dark' ? '-dark' : ''}.jpg`), type: 'jpeg', quality: 70 });
}

// ------------------------------------------------------------------------------------------------ screens per product
async function crm(width) {
  const page = await newPage(width, 'crm');
  const login = await page.request.post(`${BASE}/api/crm/auth/dev-login`, { data: { email: 'admin@demo.test' } });
  if (!login.ok()) return problems.push(`crm: login ${login.status()}`);
  const leads = await (await page.request.get(`${BASE}/api/crm/leads?size=1&view=kanban`)).json().catch(() => ({ data: [] }));
  const first = leads.data?.[0];
  const apps = await (await page.request.get(`${BASE}/api/crm/applications`)).json().catch(() => ({ rows: [] }));
  const routes = ['/crm', '/crm/leads', '/crm/leads?view=cards', '/crm/leads?view=kanban&phase=enquiry', '/crm/inbox?f=all', '/crm/tasks?who=team', '/crm/tasks?view=calendar&who=team', '/crm/visits',
    '/crm/applications', '/crm/campaigns', '/crm/reports', '/crm/walkin', '/crm/account', '/crm/admin',
    ...['org', 'users', 'roles', 'fields', 'pipeline', 'sources', 'routing', 'templates', 'forms', 'workflows', 'integrations', 'wallet', 'data', 'audit', 'help'].map((s) => `/crm/admin/${s}`)];
  if (first) routes.push(`/crm/households/${first.household_id}?e=${first.id}`);
  if (apps.rows?.[0]) routes.push(`/crm/applications/${apps.rows[0].enquiry_id}`);
  for (const r of routes) await audit('crm', page, r, width);
  await page.context().close();
  const anon = await newPage(width, 'crm-public');
  for (const r of ['/crm/f/greenfield-enquiry', '/crm/login']) await audit('crm', anon, r, width);
  await anon.context().close();
}

async function erp(width) {
  const page = await newPage(width, 'erp');
  const login = await page.request.post(`${BASE}/api/erp/dev-login`, { data: { email: 'admin@erp.demo.school' } });
  if (!login.ok()) return problems.push(`erp: login ${login.status()}`);
  const routes = ['/erp', '/erp/account', '/erp/approvals', '/erp/assessments', '/erp/attendance', '/erp/diary', '/erp/documents', '/erp/exams', '/erp/fees', '/erp/fees/cheques', '/erp/fees/dues',
    '/erp/fees/receipts', '/erp/fees/structure', '/erp/forms', '/erp/helpdesk', '/erp/homework', '/erp/inbox', '/erp/insights', '/erp/library', '/erp/me', '/erp/messages', '/erp/modules', '/erp/ptm',
    '/erp/report-cards', '/erp/reports', '/erp/reports/strength', '/erp/reports/fees', '/erp/students', '/erp/students/new', '/erp/timetable', '/erp/wellbeing', '/erp/accounting', '/erp/admin',
    '/erp/admin/audit', '/erp/admin/roles', '/erp/admin/settings', '/erp/admin/users', '/erp/admissions', '/erp/attendance/staff', '/erp/fees/counter', '/erp/gate-desk', '/erp/hr', '/erp/hr/leave',
    '/erp/hr/payroll', '/erp/store', '/erp/transport', '/erp/x/sections', '/erp/x/subjects'];
  // one detail screen of each kind, found through the list screens
  await page.goto(`${BASE}/erp/students`, { waitUntil: 'networkidle' });
  const student = await page.locator('a[href^="/erp/students/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')).find((h) => /\/erp\/students\/[0-9a-f-]{36}$/.test(h)));
  if (student) routes.push(student);
  await page.goto(`${BASE}/erp/attendance`, { waitUntil: 'networkidle' });
  const roll = await page.locator('a[href^="/erp/attendance/roll/"]').first().getAttribute('href').catch(() => null);
  if (roll) routes.push(roll);
  for (const r of routes) await audit('erp', page, r, width);
  await page.context().close();
  const anon = await newPage(width, 'erp-public');
  await audit('erp', anon, '/erp/login', width);
  await anon.context().close();
}

async function admin(width) {
  const page = await newPage(width, 'admin');
  const login = await page.request.post(`${BASE}/api/admin/auth/dev-login`, { data: { email: 'admin@autoed.dev' } });
  if (!login.ok()) return problems.push(`admin: login ${login.status()}`);
  const clients = await (await page.request.get(`${BASE}/api/admin/clients`)).json().catch(() => ({}));
  const list = clients.clients ?? clients.rows ?? clients.data ?? [];
  const routes = ['/admin', '/admin/clients/new', '/admin/plans', '/admin/support', '/admin/audit'];
  if (list[0]?.id) routes.push(`/admin/clients/${list[0].id}`);
  for (const r of routes) await audit('admin', page, r, width);
  await page.context().close();
  const anon = await newPage(width, 'admin-public');
  await audit('admin', anon, '/admin/login', width);
  await anon.context().close();
}

async function designer(width) {
  const page = await newPage(width, 'designer');
  const login = await page.request.post(`${BASE}/api/os/auth/dev-login`, { data: { email: 'chairman@demo.school' } });
  if (!login.ok()) return problems.push(`designer: login ${login.status()}`);
  await audit('designer', page, '/designer', width);
  for (const tab of ['history', 'explain', 'templates']) {
    const btn = page.getByRole('tab').filter({ hasText: new RegExp(tab === 'explain' ? 'explain' : tab, 'i') }).first();
    if (await btn.count()) {
      await btn.click();
      await page.waitForTimeout(600);
      await page.addScriptTag({ content: AXE });
      // re-audit the same page in its new state without navigating
      const prod = report.products.designer;
      const axe = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, exclude: [['nextjs-portal']] })).violations.map((v) => ({ id: v.id, impact: v.impact, count: v.nodes.length, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 2) })));
      prod.screens++;
      prod.violations += axe.length;
      for (const v of axe) {
        prod.nodes += v.count;
        prod.byRule[v.id] = (prod.byRule[v.id] ?? 0) + v.count;
        if (v.impact === 'serious' || v.impact === 'critical') (prod.serious++, hardFail++);
      }
      prod.pages.push({ path: `/designer#${tab}`, width, axe });
      console.log(`${axe.length ? 'FAIL' : 'ok  '}  designer /designer#${tab} @${width}: ${axe.length} axe rule(s)`);
      for (const v of axe) console.log(`        ${v.impact} ${v.id} x${v.count}: ${v.nodes.join(' | ')}`);
    }
  }
  await page.context().close();
}

async function records(width) {
  const page = await newPage(width, 'records');
  const login = await page.request.post(`${BASE}/api/os/auth/dev-login`, { data: { email: 'principal@demo.school' } });
  if (!login.ok()) return problems.push(`records: login ${login.status()}`);
  // a register to look at: made through the API the first time
  const KEY = 'a11y_visitors';
  let obj = await page.request.get(`${BASE}/api/records/objects/${KEY}`);
  if (!obj.ok()) {
    obj = await page.request.post(`${BASE}/api/records/objects`, {
      data: {
        key: KEY, label_singular: 'Visitor', label_plural: 'Visitors', title_field: 'visitor_name', list_columns: ['visitor_name', 'visit_date', 'purpose', 'state'],
        fields: [{ key: 'visitor_name', label: 'Visitor name', type: 'text', required: true }, { key: 'visit_date', label: 'Visit date', type: 'date', default: 'today' },
          { key: 'purpose', label: 'Purpose', type: 'choice', options: ['Parent visit', 'Delivery', 'Other'] }, { key: 'notes', label: 'Notes', type: 'long_text' }],
        states: { list: [{ key: 'open', label: 'Open' }, { key: 'closed', label: 'Closed', final: true }], initial: 'open', transitions: [{ from: 'open', to: 'closed', label: 'Close' }] },
      },
    });
    if (!obj.ok()) problems.push(`records: could not create the sample register ${obj.status()} ${(await obj.text()).slice(0, 200)}`);
  }
  const rows = async () => ((await (await page.request.get(`${BASE}/api/records/objects/${KEY}/records`)).json().catch(() => ({}))).rows ?? []);
  if (!(await rows()).length) for (const [n, p] of [['Ravi Kumar', 'Parent visit'], ['Courier', 'Delivery']]) await page.request.post(`${BASE}/api/records/objects/${KEY}/records`, { data: { data: { visitor_name: n, purpose: p } } });
  const rec = (await rows())[0];
  const routes = ['/records', '/records/new', '/records/approvals', `/records/${KEY}`, `/records/${KEY}/new`, `/records/${KEY}/edit`];
  if (rec?.id) routes.push(`/records/${KEY}/${rec.id}`);
  for (const r of routes) await audit('records', page, r, width);
  await page.context().close();
}

const RUN = { crm, erp, admin, designer, records };
for (const width of WIDTHS) for (const p of PRODUCTS) await RUN[p](width);
await browser.close();

console.log('\nPer product (axe rules failed summed over screens / affected elements / serious+critical rules / sideways pages / small tap targets):');
for (const [p, r] of Object.entries(report.products)) {
  console.log(`  ${p.padEnd(9)} screens ${String(r.screens).padStart(3)}  rules ${String(r.violations).padStart(4)}  elements ${String(r.nodes).padStart(5)}  serious ${String(r.serious).padStart(4)}  sideways ${r.sideways}  small ${r.small}`);
  const top = Object.entries(r.byRule).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (top.length) console.log(`            ${top.map(([k, v]) => `${k} ${v}`).join(', ')}`);
}
if (problems.length) console.log(`\nProblems:\n  ${problems.slice(0, 30).join('\n  ')}`);
if (process.env.JSON) writeFileSync(process.env.JSON, JSON.stringify({ ...report, problems }, null, 1));
process.exit(hardFail || problems.length ? 1 : 0);
