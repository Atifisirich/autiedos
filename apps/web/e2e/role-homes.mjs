#!/usr/bin/env node
/**
 * Browser check of the role-based homes (docs/role-homes.md) with the demo logins (docs/staging.md), on a production
 * build, at phone width (390) and desktop width (1280), in English, Hindi and Telugu:
 *  1. principal: attendance by branch, substitutions, approvals, lessons behind pace, overdue fees (ERP) and the
 *     admissions funnel (CRM); a number opens its drill-down list in one tap;
 *  2. teacher: today's periods, substitutions, plan of the day, reflections; no management card, no ERP card;
 *  3. coordinator: plan reviews and pacing risk by subject; HOD: plan reviews;
 *  4. parent (portal session): child, fees, attendance and circulars;
 *  5. no page errors, no console errors, no HTTP 5xx, no untranslated keys, no sideways scroll at 390 px.
 * Screenshots go to docs/design/role-homes-*.png.
 *
 * Prepare (own database, see docs/role-homes.md):
 *   DATABASE_URL=postgres://postgres@localhost:54322/<db> pnpm db:reset
 *   (cd apps/web && DATABASE_URL=... CRM_DATABASE_URL=postgres://crm_server@localhost:54322/<db> npx tsx e2e/role-homes-fixture.mts)
 *   next build with NEXT_PUBLIC_AUTH_PROVIDER=dev NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3750 NEXT_PUBLIC_SUPABASE_ANON_KEY=portal-e2e-anon-key
 *   next start -p 3811 with DATABASE_URL, AUTH_PROVIDER=dev, AUTH_JWT_SECRET, ERP_DATA_API_URL=http://127.0.0.1:3749
 * Run:  BASE_URL=http://localhost:3811 DATABASE_URL=... node apps/web/e2e/role-homes.mjs
 * The script starts the portal stack itself (PostgREST on 3749 behind the dev auth gateway on 3750, e2e/portal-stack.mjs).
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { start as startStack, sign, sessionFor } from './portal-stack.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const pg = require(require.resolve('pg', { paths: [new URL('../../../packages/server/', import.meta.url).pathname] }));

const BASE = process.env.BASE_URL ?? 'http://localhost:3811';
const DB = process.env.DATABASE_URL ?? 'postgres://postgres@localhost:54322/postgres';
const SHOTS = fileURLToPath(new URL('../../../docs/design/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });

const problems = [];
const notes = [];
const db = new pg.Client({ connectionString: DB });
await db.connect();
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
await db.query(`delete from private.rate_limits where key like 'login:%' or key like 'otp:%'`).catch(() => undefined);

const stack = process.env.SKIP_STACK ? null : await startStack({ databaseUrl: DB, pgrstPort: 3749, port: 3750 });

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const check = (cond, msg) => cond || problems.push(msg);

async function open(label, { width = 390, height = 844, lang = 'en' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: width < 600 ? 2 : 1 });
  await ctx.addInitScript((l) => localStorage.setItem('os_lang', l), lang);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  const page = await ctx.newPage();
  const state = { where: '' };
  page.on('pageerror', (e) => problems.push(`${label} ${state.where}: page error ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && problems.push(`${label} ${state.where}: console ${m.text().slice(0, 200)}`));
  page.on('response', (r) => r.status() >= 500 && problems.push(`${label} ${state.where}: ${r.status()} ${r.url()}`));
  const go = async (path) => {
    state.where = path;
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
  };
  return { ctx, page, go };
}

async function signIn(page, go, email) {
  await go('/login');
  await page.fill('input[name=identity]', email);
  await Promise.all([page.waitForURL(`${BASE}/`), page.click('button:not([type=button])')]);
}

async function untranslated(page, label) {
  const raw = await page.evaluate(() => [...document.body.innerText.matchAll(/\b[a-z][A-Za-z]+\.[a-z][A-Za-z_.]+\b/g)].map((m) => m[0]).filter((k) => !/\.(school|dev|com|in|test)$/.test(k)));
  if (raw.length) problems.push(`${label}: untranslated keys ${[...new Set(raw)].slice(0, 5).join(', ')}`);
}
async function noSideScroll(page, label) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
  check(w.doc <= w.win + 1, `${label}: sideways scroll at ${w.win}px (content ${w.doc}px)`);
}
const cards = (page) => page.$$eval('[data-testid^=home-card-]', (els) => els.map((e) => e.getAttribute('data-testid').replace('home-card-', '')));
const shot = (page, name) => page.screenshot({ path: `${SHOTS}role-homes-${name}.png`, fullPage: true });

/** OS staff with an ERP session cookie for the same login (the fees / marks cards read the ERP as that person). */
async function staff(email, opts) {
  const s = await open(email, opts);
  const uid = (await one(`select id from auth.users where email = $1`, [email])).id;
  await s.ctx.addCookies([{ name: 'erp_token', value: sign({ sub: uid, email }), url: BASE }]);
  // the admissions year picked in the CRM header (crm_prefs), as a principal would: the fixture's enquiries are for next year
  const year = await one(`select e.academic_year_id as id from crm.enquiries e join core.org_users u on u.org_id = e.org_id where u.user_id = $1 limit 1`, [uid]);
  if (year) await s.ctx.addInitScript((y) => localStorage.setItem('crm_prefs', JSON.stringify({ year: y, branch: null })), year.id);
  await signIn(s.page, s.go, email);
  await s.go('/os/home');
  await s.page.waitForSelector('[data-testid=role-home]');
  await s.page.waitForLoadState('networkidle');
  return s;
}

// ---------------------------------------------------------------- 1. principal
{
  const label = 'principal 390';
  const { ctx, page, go } = await staff('principal@demo.school');
  const got = await cards(page);
  for (const c of ['attendance_by_branch', 'substitutions_today', 'approvals', 'plan_alerts', 'fees_due', 'admissions']) check(got.includes(c), `${label}: card ${c} missing (got ${got.join(', ')})`);
  check(!got.includes('my_periods'), `${label}: teacher card shown to the principal`);
  check(await page.isVisible('[data-testid=home-funnel]'), `${label}: admissions funnel not drawn`);
  const enquiries = Number(await page.getAttribute('[data-testid=home-funnel-enquiries]', 'data-n').catch(() => '0'));
  const admitted = Number(await page.getAttribute('[data-testid=home-funnel-admitted]', 'data-n').catch(() => '0'));
  check(enquiries >= 10 && admitted >= 1, `${label}: admissions funnel is empty (${enquiries} enquiries, ${admitted} admitted)`);
  const fees = await page.textContent('[data-testid=home-num-fees_due]').catch(() => '');
  check(/₹/.test(fees ?? ''), `${label}: overdue fees not shown (${fees})`);
  await noSideScroll(page, label);
  await untranslated(page, label);
  await shot(page, 'principal-390');
  // one tap: the number opens the list it counts
  const n = Number((await page.textContent('[data-testid=home-num-students_absent] span')) ?? 'NaN');
  await page.click('[data-testid=home-num-students_absent]');
  await page.waitForSelector('[role=dialog]');
  const rows = await page.$$eval('[role=dialog] tbody tr', (r) => r.length);
  check(n === 0 ? rows === 0 : rows === n, `${label}: students absent ${n} but the drill-down lists ${rows}`);
  await shot(page, 'principal-390-drill');
  await page.keyboard.press('Escape');
  // Hindi and Telugu
  for (const lang of ['hi', 'te']) {
    await page.evaluate((l) => localStorage.setItem('os_lang', l), lang);
    await go('/os/home');
    await page.waitForSelector('[data-testid=role-home]');
    await page.waitForLoadState('networkidle');
    await untranslated(page, `principal ${lang}`);
    await noSideScroll(page, `principal ${lang}`);
    await shot(page, `principal-390-${lang}`);
  }
  await ctx.close();
}
{
  const { ctx, page } = await staff('principal@demo.school', { width: 1280, height: 900 });
  await noSideScroll(page, 'principal 1280');
  await shot(page, 'principal-1280');
  // landing: the "Today at school" entry
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  check(await page.isVisible('[data-testid=landing-home]'), 'landing: no link to the home');
  await ctx.close();
}

// ---------------------------------------------------------------- 2. teacher (no ERP access: the ERP cookie must not matter)
for (const [w, h] of [[390, 844], [1280, 900]]) {
  const label = `teacher ${w}`;
  const { ctx, page } = await staff('deepa.teacher9@demo.school', { width: w, height: h });
  const got = await cards(page);
  for (const c of ['my_periods', 'my_substitutions', 'plan_of_day', 'reflections']) check(got.includes(c), `${label}: card ${c} missing (got ${got.join(', ')})`);
  for (const c of ['attendance_by_branch', 'fees_due', 'admissions', 'marks_to_enter', 'plan_reviews']) check(!got.includes(c), `${label}: ${c} shown to a teacher`);
  await noSideScroll(page, label);
  await untranslated(page, label);
  await shot(page, `teacher-${w}`);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. coordinator and HOD
for (const [email, name, w] of [['coordinator@demo.school', 'coordinator', 390], ['coordinator@demo.school', 'coordinator', 1280], ['priya.hod6@demo.school', 'hod', 390]]) {
  const label = `${name} ${w}`;
  const { ctx, page } = await staff(email, { width: w, height: w < 600 ? 844 : 900 });
  const got = await cards(page);
  for (const c of ['plan_reviews', 'pacing_by_subject']) check(got.includes(c), `${label}: card ${c} missing (got ${got.join(', ')})`);
  check(!got.includes('fees_due') && !got.includes('attendance_by_branch'), `${label}: management card shown`);
  await noSideScroll(page, label);
  await untranslated(page, label);
  await shot(page, `${name}-${w}`);
  await ctx.close();
}

// ---------------------------------------------------------------- 4. parent web view (portal session)
for (const [w, h, lang] of [[390, 844, 'en'], [390, 844, 'te'], [1280, 900, 'en']]) {
  const label = `parent ${w} ${lang}`;
  const { ctx, page, go } = await open(label, { width: w, height: h, lang });
  const user = await one(`select id, email from auth.users where email = 'parent@demo.school'`);
  const session = sessionFor({ id: user.id, email: user.email });
  await ctx.addInitScript((s) => localStorage.setItem('autoed-portal-auth', JSON.stringify(s)), session);
  await go('/parent');
  await page.waitForSelector('[data-testid=parent-card-circulars]', { timeout: 20000 }).catch(() => problems.push(`${label}: parent cards did not load`));
  for (const c of ['child', 'fees', 'attendance', 'circulars']) check(await page.isVisible(`[data-testid=parent-card-${c}]`), `${label}: ${c} card missing`);
  await noSideScroll(page, label);
  await untranslated(page, label);
  await shot(page, `parent-${w}${lang === 'en' ? '' : `-${lang}`}`);
  await ctx.close();
}
{
  // signed out: the sign-in link, not an error
  const { ctx, page, go } = await open('parent signed out');
  await go('/parent');
  check(await page.isVisible('[data-testid=parent-signin]'), 'parent signed out: no sign-in prompt');
  await ctx.close();
}

await browser.close();
await stack?.stop?.();
await db.end();
for (const n of notes) console.log(`note: ${n}`);
if (problems.length) {
  console.error(`role-homes: ${problems.length} problem(s)`);
  for (const p of problems) console.error(` - ${p}`);
  process.exit(1);
}
console.log('role-homes: all checks passed');
