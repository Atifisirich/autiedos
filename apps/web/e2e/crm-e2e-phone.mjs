#!/usr/bin/env node
/**
 * CRM journeys on a phone (390 x 844), the parts the other two scripts do not already cover at that width:
 * the menu (open, navigate, close, back), front office quick add from the + button with the duplicate check and a sibling,
 * the Kanban "Move to" select (touch has no drag), the payment form's amount following the purpose, a document rejected
 * with and without a reason, an offline payment verified by accounts, front-desk check-in of today's visit, reports
 * drill-down by tap. Run crm-e2e.mjs and crm-e2e-admissions.mjs with WIDTH=390 for the rest.
 *
 *   BASE_URL=http://localhost:3217 node e2e/crm-e2e-phone.mjs
 */
import { BASE, finish, go, launch, ok, session, settle, shot, stamp, text } from './crm-lib.mjs';

const browser = await launch();
const problems = [];
const id = stamp();
const W = { width: 390, height: 844, problems };
const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

try {
  // ---- Front office: menu, quick add from the + button, duplicate, sibling
  const d = await session(browser, 'desk@demo.test', W);
  await go(d, '/crm');
  await d.click('button[aria-label="Open menu"]');
  await d.click('#crm-sidebar >> text=Visits');
  await d.waitForURL(/\/crm\/visits/);
  await d.waitForTimeout(400); // the slide-out transition
  ok('Phone menu opens and navigates', true);
  ok('Menu closes after navigating', await d.locator('#crm-sidebar').evaluate((el) => el.getBoundingClientRect().right <= 0));
  await d.goBack();
  await d.waitForURL(/\/crm$/);
  ok('Browser back returns to My day', true);

  const mobile = '93' + id + '7';
  await d.click('button[aria-label="Quick add enquiry"]');
  await d.fill('dialog[open] input[name=mobile]', mobile);
  await d.fill('dialog[open] input[name=studentName]', 'Ira Phone');
  await d.fill('dialog[open] input[name=guardianName]', 'Neha Phone');
  await d.selectOption('dialog[open] select[name=grade]', 'Grade 2');
  await d.selectOption('dialog[open] select[name=sourceId]', { index: 1 });
  ok('Quick add fits the phone (no sideways scrolling)', !(await sideways(d)));
  const box = await d.locator('dialog[open] button.btn-primary').boundingBox();
  ok('Quick add save button is reachable on screen', !!box && box.y + box.height <= 844 && box.height >= 44, JSON.stringify(box));
  await shot(d, 'phone-quick-add');
  await d.click('dialog[open] button.btn-primary');
  await d.waitForSelector('dialog[open]', { state: 'detached', timeout: 30000 });
  await settle(d);
  ok('Front office quick add saves', (await text(d)).match(/Enquiry saved|assigned to/) !== null || d.url().includes('/households/'));

  await d.click('button[aria-label="Quick add enquiry"]');
  await d.fill('dialog[open] input[name=mobile]', mobile);
  await d.waitForSelector('dialog[open] >> text=This family is already with us', { timeout: 15000 });
  ok('Duplicate warning on the phone', true);
  await d.fill('dialog[open] input[name=studentName]', 'Arjun Phone');
  await d.selectOption('dialog[open] select[name=grade]', 'Grade 5');
  await d.selectOption('dialog[open] select[name=sourceId]', { index: 1 });
  await d.click("dialog[open] button:has-text('Save to this household')");
  await d.waitForSelector('text=Sibling added to the existing household', { timeout: 30000 });
  ok('Second child on the same mobile becomes a sibling', true);
  await d.context().close();

  // ---- Admin: Kanban move by select; payment amount; document reject; reports drill-down
  const a = await session(browser, 'admin@demo.test', W);
  await go(a, '/crm/leads?view=kanban&phase=enquiry');
  const card = a.locator("section[aria-label='New'] article").first();
  const name = await card.locator('a').first().innerText();
  const sel = card.locator('select');
  const h = (await sel.boundingBox())?.height ?? 0;
  ok('Kanban "Move to" is a full-size control on the phone', h >= 44, `height ${h}`);
  await sel.selectOption({ label: 'Connected' });
  await a.waitForFunction((n) => [...document.querySelectorAll("section[aria-label='Connected'] article a")].some((x) => x.textContent === n), name, { timeout: 30000 });
  ok('Kanban: "Move to" moves the card on a phone', true);

  // a family of our own for the application checks
  const created = await (await a.request.post(`${BASE}/api/crm/leads`, { data: { mobile: '92' + id + '5', studentName: 'Pay Phone', guardianName: 'Pay Parent', grade: 'Grade 4', branchId: (await (await a.request.get(`${BASE}/api/crm/shell`)).json()).branches[0].id, sourceId: (await (await a.request.get(`${BASE}/api/crm/shell`)).json()).sources[0].id, consent: true } })).json();
  const fam = `/crm/households/${created.householdId}?e=${created.enquiryId}`;
  await go(a, fam);
  await a.click("button[aria-expanded]:has-text('Form / payment')");
  const reg = await a.inputValue('form input[name=amount]');
  await a.selectOption('form select[name=purpose]', 'Admission fee');
  const adm = await a.inputValue('form input[name=amount]');
  ok('Payment amount follows the purpose (registration vs admission fee)', reg !== adm && Number(adm) > 0, `${reg} -> ${adm}`);
  await a.click("button:has-text('Start application')");
  await a.waitForSelector('text=Stage moved from New to Form started');
  await go(a, `/crm/applications/${created.enquiryId}`);
  ok('Application page fits the phone', !(await sideways(a)));
  const docForm = a.locator('main form:has(input[type=file])').first();
  await docForm.locator('input[type=file]').setInputFiles({ name: 'tc.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF demo') });
  await docForm.locator('button').click();
  await a.waitForSelector("button:has-text('Reject')");
  await a.locator("button:has-text('Reject')").first().click();
  await a.waitForSelector('text=Say why the document is rejected');
  ok('Rejecting without a reason asks for one', true);
  await a.fill('input[aria-label="Reason if rejecting"]', 'Photo is blurred');
  await a.locator("button:has-text('Reject')").first().click();
  await a.waitForSelector('text=Reason: Photo is blurred');
  ok('Rejected document shows the reason', true);
  await shot(a, 'phone-application');

  // Front office records a cash registration fee; accounts verify it
  const d2 = await session(browser, 'desk@demo.test', W);
  const pay = await d2.request.post(`${BASE}/api/crm/leads/${created.enquiryId}/payment`, { data: { purpose: 'Registration fee', amount: 1000, mode: 'cash' } });
  const payMsg = (await pay.json().catch(() => ({}))).message ?? `${pay.status()}`;
  await d2.context().close();
  const acc = await session(browser, 'accounts@demo.test', W);
  await go(acc, '/crm/applications');
  const queue = await text(acc);
  ok('Accounts see the cash payment waiting', queue.includes('Pay Phone') || queue.includes('Pay Parent'), payMsg);
  await go(acc, `/crm/applications/${created.enquiryId}`);
  if (await acc.locator("button:has-text('Mark received')").count()) {
    await acc.fill('input[aria-label="Payment reference"]', 'CASH-' + id);
    await acc.click("button:has-text('Mark received')");
    await acc.waitForSelector('text=/RCPT-\\d+/');
    ok('Accounts verify the offline payment and a receipt is issued', true);
  } else ok('Accounts verify the offline payment and a receipt is issued', false, 'no Mark received button');
  await shot(acc, 'phone-accounts');
  await acc.context().close();

  // Today's visit: counsellor books it, front desk checks the family in on the phone
  // the server reads a date-time field as school time (IST)
  const local = new Date(Date.now() + 20 * 60e3 + 330 * 60e3).toISOString().slice(0, 16);
  const v = await a.request.post(`${BASE}/api/crm/leads/${created.enquiryId}/visit`, { data: { type: 'campus_tour', slotAt: local } });
  ok('Visit booked for today', v.ok(), await v.text());
  const d3 = await session(browser, 'desk@demo.test', W);
  await go(d3, '/crm/visits');
  const row = d3.locator('tr', { hasText: 'Pay Phone' });
  const btn = row.locator("button:has-text('Check in'):visible");
  const bb = await btn.boundingBox();
  ok('Check in button is on screen without scrolling sideways', !!bb && bb.x >= 0 && bb.x + bb.width <= 390, JSON.stringify(bb));
  await btn.click();
  await d3.waitForSelector('tr:has-text("Pay Phone") >> text=Arrived');
  ok('Front desk checks the family in', true);
  await shot(d3, 'phone-visits');
  await d3.context().close();

  // Reports drill-down by tap
  await go(a, '/crm/reports');
  await a.click('main a:has-text("Enquiries")');
  await a.waitForURL(/\/crm\/leads/);
  ok('Reports number opens the matching lead list', true);
  await a.context().close();

  ok('No page errors, console errors or server errors on the way', problems.length === 0, problems.slice(0, 4).join(' | '));
} catch (e) {
  console.error('E2E crashed:', String(e.message ?? e).split('\n').slice(0, 6).join('\n'));
  ok('script ran to the end', false);
} finally {
  await browser.close();
  finish();
}
