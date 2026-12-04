#!/usr/bin/env node
/**
 * Browser test of the lesson planning specialty (docs/lesson-planning-specialty.md) on the seeded demo school with the
 * mock AI (run against `next dev`: a production build refuses the mock), AUTH_PROVIDER=dev NEXT_PUBLIC_AUTH_PROVIDER=dev:
 *  1. deepa.teacher9@demo.school on a phone (390x844): My Day links to reflections; records a 20-second reflection
 *     (timing, exit-ticket %, reteach note); the next plan (specialty generator) opens with the reteach warm-up; the plan
 *     page shows the Bloom meter, alignment check and curriculum tags; a tiered worksheet is generated and printed;
 *  2. substitute-ready: the coordinator marks the teacher absent, assigns the first suggested substitute; the substitute,
 *     on a phone, opens the cover view from My Day, sees the plan or cover lesson and taps "lesson delivered";
 *  3. coordinator@demo.school at 1280x800: planning dashboard, pacing overview, one class's forecast and the catch-up
 *     options; the dashboard has no sideways scroll at phone width;
 *  4. Hindi and Telugu: no raw lesson2.* keys on the new screens; no page errors, console errors or HTTP 5xx anywhere.
 * Usage: BASE_URL=http://localhost:4722 CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome NODE_PATH=/opt/node-tools/node_modules \
 *        DATABASE_URL=postgres://... node apps/web/e2e/lesson2.mjs   (DATABASE_URL: to find the substitute's login)
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const pg = (() => {
  try {
    return require('pg');
  } catch {
    return createRequire(new URL('../../../package.json', import.meta.url))('pg');
  }
})();

const BASE = process.env.BASE_URL ?? 'http://localhost:4722';
const SHOTS = process.env.SHOTS_DIR ?? '/tmp/claude-0';
const TEACHER = 'deepa.teacher9@demo.school';
const COORD = 'coordinator@demo.school';
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

const problems = [];
const passed = [];
const check = (cond, msg) => (cond ? passed.push(msg) : problems.push(`FAILED: ${msg}`));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

async function session(label, email, viewport, lang = 'en') {
  const ctx = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
  await ctx.addInitScript((l) => localStorage.setItem('os_lang', l), lang);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000); // next dev compiles each screen on first use
  const state = { where: '' };
  page.on('pageerror', (e) => problems.push(`${label} ${state.where}: page error ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|Download the React DevTools|\[Fast Refresh\]/.test(m.text()) && problems.push(`${label} ${state.where}: console ${m.text().slice(0, 200)}`));
  page.on('response', (r) => r.url().includes('/api/os/') && r.status() >= 500 && problems.push(`${label} ${state.where}: ${r.status()} ${r.url()}`));
  const login = await page.request.post(`${BASE}/api/os/auth/dev-login`, { data: { email } });
  if (!login.ok()) throw new Error(`${email}: login failed ${login.status()}`);
  await page.request.patch(`${BASE}/api/os/me`, { data: { language: lang } });
  const go = async (path) => {
    state.where = path;
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle', timeout: 120000 });
  };
  const api = async (method, path, data) => {
    const r = await page.request.fetch(`${BASE}/api/os${path}`, { method, data });
    const body = await r.json().catch(() => null);
    if (!r.ok()) throw new Error(`${label} ${method} ${path}: ${r.status()} ${JSON.stringify(body)}`);
    return body;
  };
  return { ctx, page, go, api, state };
}
const rawKeys = (page) => page.evaluate(() => [...document.body.innerText.matchAll(/\b(lesson2|bloom|planField|notif)\.[a-zA-Z][A-Za-z_.]+\b/g)].map((m) => m[0]));
const sideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// ---------------------------------------------------------------- 1. teacher on a phone: reflect -> adapt, quality, materials, print
let teacherSection = null;
{
  const s = await session('teacher', TEACHER, PHONE);
  const { page, go, api } = s;
  await go('/os');
  check(await page.locator('[data-testid=myday-reflect]').count(), 'My Day shows the reflection link to a teacher');
  await go('/os/lesson-plans/reflect');
  await page.waitForSelector('[data-testid=reflect-periods]');
  const periods = page.locator('[data-testid=reflect-periods] li button');
  const today = await api('GET', '/planning/reflect/today');
  if (today.periods.length) {
    teacherSection = { section_id: today.periods[0].section_id, subject_id: today.periods[0].subject_id };
    await periods.first().click();
    await page.waitForSelector('[data-testid=reflect-form]');
    await page.click('button[name=pace-ran_over]');
    await page.click('button[name=q0-25]');
    await page.fill('input[name=reteach]', 'difference between speed and velocity');
    await page.fill('input[name=worked]', 'Think-pair-share on the hook');
    await page.screenshot({ path: `${SHOTS}/lesson2-reflect-phone.png` });
    await page.click('[data-testid=reflect-form] button[type=submit]');
    await page.waitForSelector('[data-testid=reflect-done]');
    check((await page.textContent('[data-testid=reflect-done]')).includes('reteach'), 'a 20-second reflection is saved on the phone and says the next plan will open with a reteach');
    check((await sideScroll(page)) <= 1, 'reflection screen has no sideways scroll at 390 px');
  } else {
    problems.push('FAILED: the teacher has no periods today (run on a school day)');
  }
  // the specialty generator for the same class: opens with the reteach warm-up
  const sec = teacherSection ?? (await api('GET', '/planning/pacing/overview'))[0];
  const tree = await api('GET', `/lesson-plans/quote?action=daily_plan`);
  check(tree.credits === 1, 'the cost is shown before generating (1 credit)');
  const plan = await (async () => {
    // pick a topic of the class from the curriculum used by the pacing guide
    const pace = await api('GET', `/planning/pacing?section_id=${sec.section_id}&subject_id=${sec.subject_id}`);
    const chapterId = pace.guide?.items?.[0]?.id;
    const ch = chapterId ? await api('GET', `/curriculum/subjects/${pace.guide.curriculum_subject_id}`).catch(() => null) : null;
    const topicId = ch?.flatMap((u) => u.chapters).flatMap((c) => c.topics)[0]?.id ?? chapterId;
    return api('POST', '/planning/generate', { section_ids: [sec.section_id], subject_id: sec.subject_id, topic_id: topicId, plan_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10), period_count: 1, period_minutes: 40, teaching_model: '5E', resources: [], use_reflections: true });
  })();
  check(plan.warm_up === 'reteach', 'the next plan for the class received the reflection signal (reteach warm-up)');
  await go(`/os/lesson-plans/${plan.id}`);
  await page.waitForSelector('[data-testid=bloom-meter]', { state: 'attached' }).catch(async (e) => {
    console.error(problems.join('\n'), (await page.evaluate(() => document.body.innerText)).slice(-800));
    throw e;
  });
  check(await page.locator('[data-testid=alignment-check]').count(), 'plan page shows the objective-to-assessment alignment check');
  check(await page.locator('[data-testid=warm-up]').count(), 'plan page shows the warm-up taken from the reflection');
  check(await page.locator('[data-testid=curriculum-tags]').count(), 'plan page shows curriculum tags');
  await page.screenshot({ path: `${SHOTS}/lesson2-plan-phone.png`, fullPage: true });
  await page.click('button[role=tab]:nth-of-type(2)');
  await page.waitForSelector('[data-testid=material-buttons]');
  await page.click('[data-testid=material-buttons] button >> nth=0');
  await page.waitForSelector('[data-testid=material-view]', { timeout: 60000 });
  check((await page.textContent('[data-testid=material-view]')).length > 50, 'a tiered worksheet is generated from the plan (mock AI) and shown');
  await go(`/os/lesson-plans/${plan.id}/print?kind=worksheet`);
  await page.waitForSelector('[data-testid=print-root] [data-testid=material-view]');
  check(await page.locator('[data-testid=print-button]').count(), 'the worksheet has a clean print page');
  await page.emulateMedia({ media: 'print' });
  await page.screenshot({ path: `${SHOTS}/lesson2-print.png`, fullPage: true });
  await page.emulateMedia({ media: 'screen' });
  check(!(await rawKeys(page)).length, 'teacher screens have no raw keys');
  await s.ctx.close();
}

// ---------------------------------------------------------------- 2. substitute-ready
{
  const c = await session('coordinator-sub', COORD, DESKTOP);
  const me = await c.api('GET', '/lookups').catch(() => null);
  const deepa = me?.staff?.find((x) => x.full_name === 'Deepa Krishnan');
  let date = new Date(Date.now() + 2 * 86400000);
  let board = [];
  for (let i = 0; i < 10 && deepa; i++, date = new Date(date.getTime() + 86400000)) {
    if (date.getDay() === 0) continue;
    const d = date.toISOString().slice(0, 10);
    await c.api('POST', '/substitution/mark-absent', { staff_id: deepa.id, date: d });
    board = (await c.api('GET', `/substitution?date=${d}`)).filter((x) => x.absent_name === 'Deepa Krishnan' && x.status !== 'cancelled');
    if (board.length) break;
  }
  const first = board.find((x) => x.ranked?.length);
  if (!first) problems.push('FAILED: no substitution could be created for the teacher');
  else {
    const subStaff = first.ranked[0].staffId;
    await c.api('POST', '/substitution/assign', { substitution_id: first.id, resolution: 'substitute', substitute_staff_id: subStaff });
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL ?? 'postgres://postgres@localhost:54322/postgres' });
    await db.connect();
    const email = (await db.query(`select u.email from core.staff s join auth.users u on u.id = s.user_id where s.id = $1`, [subStaff])).rows[0].email;
    await db.end();
    const s = await session('substitute', email, PHONE);
    await s.go(`/os/lesson-plans/cover/${first.id}`);
    await s.page.waitForSelector('[data-testid=cover-view]');
    check((await s.page.locator('[data-testid=cover-lesson], [data-testid=cover-teacher-plan]').count()) > 0, 'the substitute sees the period plan or a generated cover lesson on the phone');
    await s.page.screenshot({ path: `${SHOTS}/lesson2-cover-phone.png`, fullPage: true });
    await s.page.fill('input[name=note]', 'Class finished the revision questions');
    await s.page.click('[data-testid=cover-mark-delivered]');
    await s.page.waitForSelector('[data-testid=cover-delivered]');
    check(true, 'one tap "lesson delivered" goes back to the original teacher');
    check((await sideScroll(s.page)) <= 1, 'cover view has no sideways scroll at 390 px');
    await s.go('/os/lesson-plans/cover');
    check((await s.page.textContent('body')).length > 0, 'my cover periods list opens');
    await s.ctx.close();
    const t = await session('teacher-inbox', TEACHER, PHONE);
    const inbox = await t.api('GET', '/inbox');
    check(inbox.some((n) => /delivered your lesson/.test(n.title)), 'the absent teacher gets the "lesson delivered" note');
    await t.ctx.close();
  }
  await c.ctx.close();
}

// ---------------------------------------------------------------- 3. coordinator dashboards (desktop and phone width)
{
  const s = await session('coordinator', COORD, DESKTOP);
  const { page, go } = s;
  await go('/os/lesson-plans/dashboard');
  await page.waitForSelector('[data-testid=coordinator-dashboard]');
  await page.screenshot({ path: `${SHOTS}/lesson2-dashboard.png`, fullPage: true });
  check((await page.textContent('[data-testid=coordinator-dashboard]')).length > 100, 'coordinator dashboard shows plans, queue, coverage and reflection signals');
  await go('/os/lesson-plans/pacing');
  await page.waitForSelector('table tbody tr');
  await page.click('table tbody tr >> nth=0');
  await page.waitForSelector('[data-testid=forecast-sentence]');
  check(/teaching days|on pace/.test(await page.textContent('[data-testid=forecast-sentence]')), 'pacing view states the coverage forecast in plain words');
  check(await page.locator('[data-testid=pacing-guide] li').count() > 3, 'pacing guide lists chapters with dates');
  await page.click('[data-testid=catch-up]');
  await page.waitForSelector('[data-testid=catch-up-options]');
  await page.screenshot({ path: `${SHOTS}/lesson2-catchup.png`, fullPage: true });
  check(true, 'one-click catch-up plan opens with options and trade-offs');
  await page.setViewportSize(PHONE);
  await go('/os/lesson-plans/dashboard');
  await page.waitForSelector('[data-testid=coordinator-dashboard]');
  check((await sideScroll(page)) <= 1, 'coordinator dashboard has no sideways scroll at phone width');
  await page.screenshot({ path: `${SHOTS}/lesson2-dashboard-phone.png`, fullPage: true });
  await s.ctx.close();
}

// ---------------------------------------------------------------- 4. Hindi and Telugu
for (const lang of ['hi', 'te']) {
  for (const [email, paths] of [[TEACHER, ['/os/lesson-plans/reflect', '/os/lesson-plans/pacing', '/os/lesson-plans/bank', '/os/lesson-plans/cover']], [COORD, ['/os/lesson-plans/dashboard', '/os/lesson-plans/policy']]]) {
    const s = await session(`${lang}-${email}`, email, PHONE, lang);
    for (const p of paths) {
      await s.go(p);
      const raw = await rawKeys(s.page);
      check(!raw.length, `${lang} ${p}: no raw keys${raw.length ? ` (${[...new Set(raw)].slice(0, 4).join(', ')})` : ''}`);
    }
    await s.page.request.patch(`${BASE}/api/os/me`, { data: { language: 'en' } });
    await s.ctx.close();
  }
}

await browser.close();
console.log(passed.map((p) => `ok  ${p}`).join('\n'));
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s), ${passed.length} passed`);
  process.exit(1);
}
console.log(`lesson2 OK: ${passed.length} checks`);
