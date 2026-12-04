#!/usr/bin/env node
/**
 * Browser test of the timetable specialty (docs/timetable-specialty.md) on the seeded demo school:
 *  1. coordinator@demo.school at 1280x800: Options tab -> generate three options -> option cards with scores and
 *     trade-offs -> choose one -> grid shows a quality score and "why" panel -> dragging a lesson shows the live clash
 *     check and quality change -> pin a cell; What if tab: teacher on leave -> repair options; Compare tab: diff of two
 *     versions; Workload tab: heat map; Rules tab: settings screen; print view and parent view render;
 *  2. substitution: the coordinator marks a teacher absent and sends an offer from the board;
 *  3. the offered teacher at 390x844 sees the offer card and accepts it; deepa.teacher9@demo.school at 390x844 sees her
 *     own timetable as a day list with no sideways scroll;
 *  4. no page errors, console errors or HTTP 5xx anywhere.
 * Usage: BASE_URL=http://localhost:4610 CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome DATABASE_URL=postgres://... node apps/web/e2e/timetable.mjs
 * (DATABASE_URL lets it find the offered teacher's e-mail; the demo seed must be loaded.)
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL ?? 'http://localhost:4610';
const SHOTS = process.env.SHOTS_DIR ?? '/tmp/claude-0';
const COORD = 'coordinator@demo.school';
const TEACHER = 'deepa.teacher9@demo.school';

const problems = [];
const passed = [];
const check = (cond, msg) => (cond ? passed.push(msg) : problems.push(`FAILED: ${msg}`));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

async function session(email, viewport) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(() => localStorage.setItem('os_lang', 'en'));
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  const state = { where: '' };
  page.on('pageerror', (e) => problems.push(`${email} ${state.where}: page error ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && problems.push(`${email} ${state.where}: console ${m.text().slice(0, 200)}`));
  page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && problems.push(`${email} ${state.where}: ${r.status()} ${r.url()}`));
  const login = await page.request.post(`${BASE}/api/os/auth/dev-login`, { data: { email } });
  if (!login.ok()) throw new Error(`login ${email}: ${login.status()}`);
  await page.request.patch(`${BASE}/api/os/me`, { data: { language: 'en' } });
  const go = async (path) => {
    state.where = path;
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
  };
  const api = async (method, path, data) => {
    const r = await page.request.fetch(`${BASE}/api/os${path}`, { method, data });
    return { status: r.status(), json: await r.json().catch(() => null) };
  };
  return { ctx, page, go, api, state };
}
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const tab = (page, name) => page.getByRole('tab', { name }).click();

// ------------------------------------------------------------------ 1. coordinator, desktop
const c = await session(COORD, { width: 1280, height: 800 });
await c.go('/os/timetable');
await tab(c.page, 'Options');
await c.page.fill('[data-testid=options-name]', `Browser run ${Date.now() % 10000}`);
await c.page.click('[data-testid=options-generate]');
// the background job runs on the cron tick; in tests nudge it through the jobs endpoint if the server has no cron
for (let i = 0; i < 60; i++) {
  const cards = await c.page.locator('[data-testid=option-cards] [data-testid=quality-score]').count();
  const busy = await c.page.locator('[data-testid=option-cards]').getByText('Generating').count();
  if (cards >= 3 && !busy) break;
  if (process.env.CRON_SECRET) await c.page.request.get(`${BASE}/api/cron/tick`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, timeout: 180000 }).catch(() => {});
  await c.page.waitForTimeout(2000);
}
const scored = await c.page.locator('[data-testid=option-cards] [data-testid=quality-score]').count();
check(scored >= 3, 'three option cards with a quality score');
check((await c.page.getByText('Trade-offs').count()) >= 3, 'each option explains its trade-offs');
check((await c.page.locator('[data-testid=option-cards] li').filter({ hasText: /Fewer|More|About the same/ }).count()) > 0, 'trade-offs are in words');
await c.page.screenshot({ path: `${SHOTS}/tt-options-1280.png` });
await c.page.click('[data-testid=choose-balanced]');
await c.page.waitForSelector('[data-testid=tt-grid]');
await c.page.waitForSelector('[data-testid=quality-score]');
check(true, 'chosen option opens in the grid with its quality score');
await c.page.getByText('Why this score?').click();
check(await c.page.locator('[data-testid=quality-panel]').isVisible(), 'the score is explained component by component');
// drag a lesson: live clash check and quality change appear while hovering a cell
await c.page.waitForSelector('[data-entry][draggable=true]', { timeout: 15000 }).catch(() => {});
const src = c.page.locator('[data-entry][draggable=true]').first();
const target = c.page.locator('td[data-cell="3-2"]');
if (await src.count()) {
  await src.dragTo(target, { steps: 5 }).catch(() => {});
  await c.page.waitForTimeout(800);
  const moved = (await c.page.locator('[data-testid=last-move]').count()) + (await c.page.getByText('Clashes found').count());
  check(moved > 0, 'drag and drop is checked (moved with quality change, or clashes listed)');
  if (await c.page.getByText('Clashes found').count()) await c.page.getByRole('button', { name: 'Cancel' }).click();
} else problems.push('FAILED: no draggable lesson in the chosen draft');
await c.page.locator('[data-testid=pin-toggle]', { hasText: /^Pin$/ }).first().click();
await c.page.getByText('Unpin').first().waitFor({ timeout: 10000 }).catch(() => {});
check((await c.page.getByText('Unpin').count()) > 0, 'a cell can be pinned');
await c.page.screenshot({ path: `${SHOTS}/tt-grid-1280.png` });

await tab(c.page, 'What if');
const staff = await c.page.locator('[data-testid=whatif-staff] option').nth(1).getAttribute('value');
await c.page.selectOption('[data-testid=whatif-staff]', staff);
await c.page.click('[data-testid=whatif-run]');
await c.page.waitForSelector('[data-testid=whatif-result]', { timeout: 60000 });
check((await c.page.locator('[data-testid^=repair-]').count()) >= 2, 'what-if lists repair options with their quality change');
await c.page.click('[data-testid=whatif-save]');
await c.page.waitForTimeout(1000);
check((await c.page.getByText('Teacher on leave').count()) > 1, 'a scenario can be saved');
await c.page.screenshot({ path: `${SHOTS}/tt-whatif-1280.png` });

await tab(c.page, 'Compare versions');
await c.page.waitForSelector('[data-testid=diff-result]', { timeout: 20000 }).catch(() => {});
check((await c.page.locator('[data-testid=diff-result]').count()) === 1, 'two versions can be compared');
await tab(c.page, 'Teacher workload');
await c.page.waitForSelector('[data-testid=heatmap]');
check(true, 'workload heat map renders');
await tab(c.page, 'Rules');
await c.page.waitForSelector('[data-testid=tt-settings]');
check((await c.page.locator('[data-testid^=w-]').count()) === 11, 'all eleven weights can be set');
await c.page.screenshot({ path: `${SHOTS}/tt-rules-1280.png` });

const sec = await c.api('GET', '/lookups');
const sectionId = sec.json?.sections?.[0]?.id;
await c.go(`/os/timetable/print?by=section&id=${sectionId}`);
check((await c.page.locator('[data-testid=print-view] td').count()) > 10, 'print view renders the class timetable');
await c.go(`/os/timetable/print?by=section&id=${sectionId}&audience=parent`);
await c.page.waitForSelector('[data-testid=parent-ics]', { timeout: 10000 }).catch(() => {});
check((await c.page.locator('[data-testid=parent-ics]').count()) === 1, 'parent view offers an add-to-calendar link');

// ------------------------------------------------------------------ 2. substitution offer from the board
const pub = await c.api('GET', '/timetable/grid?by=section&id=' + sectionId);
const entries = pub.json?.entries ?? [];
const pick = entries.find((e) => e.staff_id && e.day >= 1 && e.day <= 5);
let offerEmail = null;
if (pick) {
  let d = new Date();
  for (let i = 0; i < 14; i++) {
    d = new Date(Date.now() + (i + 1) * 86400000);
    if (((d.getDay() + 6) % 7) + 1 === pick.day) break;
  }
  const date = d.toISOString().slice(0, 10);
  await c.api('POST', '/substitution/mark-absent', { staff_id: pick.staff_id, date });
  await c.go(`/os/substitution?date=${date}`);
  const send = c.page.locator('[data-testid=send-offer]').first();
  if (await send.count()) {
    await send.click();
    await c.page.waitForSelector('[data-testid=offer-pending]', { timeout: 10000 }).catch(() => {});
  }
  const offers = await c.api('GET', `/substitution/offers?date=${date}`);
  const open = (offers.json ?? []).filter((o) => o.status === 'offered' && (!o.expires_at || new Date(o.expires_at) > new Date())).sort((a, b) => String(b.offered_at).localeCompare(String(a.offered_at)))[0];
  check(!!open, 'an offer is waiting on the board');
  if (open && process.env.DATABASE_URL) {
    const pg = require('pg');
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    offerEmail = (await db.query(`select u.email from core.staff s join auth.users u on u.id = s.user_id where s.id = $1`, [open.staff_id])).rows[0]?.email ?? null;
    await db.end();
  }
}
await c.ctx.close();

// ------------------------------------------------------------------ 3. phone: the offered teacher accepts; Deepa's day list
if (offerEmail) {
  const o = await session(offerEmail, { width: 390, height: 844 });
  await o.go('/os/substitution');
  await o.page.waitForSelector('[data-testid=offer-card]', { timeout: 10000 }).catch(() => {});
  check((await o.page.locator('[data-testid=offer-card]').count()) > 0, 'the offered teacher sees the offer card at 390 px');
  check(await noSideScroll(o.page), 'offer screen has no sideways scroll at 390 px');
  await o.page.screenshot({ path: `${SHOTS}/tt-offer-390.png` });
  if (await o.page.locator('[data-testid=offer-accept]').count()) await o.page.locator('[data-testid=offer-accept]').first().click();
  await o.page.waitForTimeout(1500);
  check((await o.page.getByText('Accepted.').count()) > 0, 'the teacher accepts the offer from the phone');
  await o.ctx.close();
} else problems.push('FAILED: could not find the offered teacher (set DATABASE_URL)');

const t = await session(TEACHER, { width: 390, height: 844 });
await t.go('/os/timetable');
await t.page.waitForSelector('[data-testid=day-list] li', { timeout: 15000 }).catch(() => {});
check((await t.page.locator('[data-testid=day-list] li').count()) > 0, 'teacher sees her own timetable as a day list at 390 px');
check(await noSideScroll(t.page), 'teacher timetable has no sideways scroll at 390 px');
check((await t.page.getByRole('tab', { name: 'What if' }).count()) === 0, 'teachers do not get the coordinator tools');
await t.page.screenshot({ path: `${SHOTS}/tt-teacher-390.png`, fullPage: true });
await t.go('/os/substitution');
check(await noSideScroll(t.page), 'teacher substitution screen has no sideways scroll at 390 px');
await t.ctx.close();

await browser.close();
console.log(passed.map((p) => `ok  ${p}`).join('\n'));
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`timetable OK: ${passed.length} checks`);
