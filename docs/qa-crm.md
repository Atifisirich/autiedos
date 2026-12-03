# CRM QA pass: phone (390 px) and desktop (1280 px)

Date: 2026-12-03. Local production build (`next build` + `next start`), database `qacrm` built with the full `pnpm db:reset` and
`e2e/crm-seed.mts` (Greenfield Demo School), `AUTH_PROVIDER=dev`, `DEMO_PAYMENTS=1`, Playwright with the preinstalled Chromium.
Signed in as `admin@`, `meera@` (counsellor; the seed has no Admission Head user, see below), `rahul@`, `desk@` (front office)
and `accounts@demo.test`, plus the public pages with no sign-in.

## What was tested

| Journey | 390 | 1280 | How |
|---|---|---|---|
| Phone menu: open, navigate, closes after navigating, browser back | yes | – | `crm-e2e-phone.mjs` |
| Quick add from the + button and with `n`; duplicate warning while typing; same child = re-enquiry; new child on the same mobile = sibling | yes | yes | `crm-e2e.mjs` (WIDTH=390 and 1280), `crm-e2e-phone.mjs` |
| My day for every role, lead table / cards / Kanban, phase tabs, chips, filters, saved views | yes | yes | `crm-qa.mjs`, `crm-shots.mjs` |
| Kanban: drag (desktop) and the card's "Move to" select (touch), closure reason dialog | yes | yes | `crm-e2e-admissions.mjs`, `crm-e2e-phone.mjs` |
| 360 family page: call outcome, next-action rule, WhatsApp template message, note, tasks (complete, next action), visit booking, stage change with closure reason, custom fields, masking of sensitive values | yes | yes | `crm-e2e.mjs`, `crm-e2e-admissions.mjs` |
| Visits: front-desk check-in of today's visit, walk-in desk token | yes | yes | `crm-e2e-phone.mjs`, `crm-e2e.mjs` |
| Applications: start, parent link on a phone (save and resume, submit, document upload), documents verify, reject without and with a reason, payment link (failed then paid), offline cash recorded by front office and verified by accounts, confirm admission locked until complete, confirm, **student created in `core.students`** | yes | yes | `crm-e2e-admissions.mjs`, `crm-e2e-phone.mjs` |
| Campaigns: draft with audience size and cost, send, results | yes | yes | `crm-e2e-admissions.mjs` |
| Inbox: simulated parent reply, reply, 24 hour window, STOP opt-out blocks the next send | yes | yes | `crm-e2e-admissions.mjs` |
| Reports: every KPI drills down to the lead list; per-table CSV; CSV export with watermark; counsellor cannot export | yes | yes | `crm-e2e.mjs`, `crm-e2e-phone.mjs` |
| Admin console: users (invite form), roles matrix, fields (new custom field live on the family page), pipeline editor, sources, routing, templates, forms, workflows (editor and test run), integrations (API key create/reject), wallet, data (CSV import, review, undo), audit, help; rollover to a new year | yes | yes | `crm-e2e.mjs`, `crm-e2e-admissions.mjs`, `crm-qa.mjs` |
| Public enquiry form `/crm/f/greenfield-enquiry` (re-enquiry, UTM kept) and application / payment links on a phone | yes | yes | `crm-e2e.mjs` (anon context at WIDTH), `crm-e2e-admissions.mjs` |
| Role limits: counsellor cannot open admin or a colleague's family; front office cannot open reports or admin | yes | yes | `crm-e2e.mjs`, `crm-e2e-admissions.mjs` |
| Designer CRM scenarios (`/designer` as `admin@demo.test`): "new enquiry follow-up within 24h else escalate to admission head" and the routing example: preview, no sideways scroll, no 4xx/5xx or console errors | yes | – | ad-hoc script against `next dev` (the designer's mock AI needs dev); `e2e/designer.mjs` covers publish and undo |

Every screen, for every role, at both widths is also audited by the new **`e2e/crm-qa.mjs`**: page and console errors, any 4xx/5xx
of `/api/crm`, sideways scrolling, content cut off by an `overflow:hidden` box, controls drawn over each other, text under WCAG AA
contrast, and (at 390 px) tap targets under 44 x 44 px.

## Bugs found and fixed (14)

| # | Where | Before | After |
|---|---|---|---|
| 1 | Family page "Form / payment" and application page "Payments" | Switching *For* between Registration fee and Admission fee kept the other fee's amount (₹1,500 sent as the admission fee link) | The amount follows the purpose; still editable |
| 2 | Workflows (`packages/crm-server/src/workflows.ts`) | An alert to a role nobody holds (the designer's "escalate to admission head" in a school without an Admission Head user, like Greenfield) went to nobody, silently | Falls back to the branch heads (people who may reassign there); run log says so. Test in `core.test.ts` |
| 3 | Change stage panel | A stage needing an expected decision date said "Choose a closure reason." | Says what is missing (visit, decision date, closure reason) |
| 4 | "Send the form link on WhatsApp" | Did nothing when the "Application link" template was missing or not approved | Error toast saying which template to add or approve |
| 5 | Visits screen at 390 px | Check in / No-show were in the 6th table column, off screen; front desk had to scroll the table sideways | Grade, host, status and the buttons sit under the family name on phones |
| 6 | Admin section pages at 390 px | 15 section links stacked above the page; the page title started below the first screen | One scrolling row of sections; the current one scrolled into view |
| 7 | Parent application link (`/crm/apply`) | File input had `capture="environment"`: on Android it opens the camera only, so a parent could not attach an existing PDF | Camera or file picker, parent's choice |
| 8 | Family page visit card | After front-desk check-in it still said "Scheduled" and offered No-show | Shows "Arrived 1:50 pm"; No-show hidden once arrived; type capitalised ("Campus tour") |
| 9 | Inbox thread header at 390 px | "Close / Reopen" was pushed past the card's right edge | Card headers wrap |
| 10 | Every screen at 390 px | Buttons 36 px, small buttons 30 px, chips 28 px, fields 36 px with 14 px text (iOS zooms in on focus), tabs 36 px, Kanban "Move to" 28 px, sidebar links 40 px, file buttons 22 px | 44 px tall on phones and touch screens, 16 px field text, 24 px checkboxes with 44 px labels, larger file buttons; desktop unchanged |
| 11 | Small links at 390 px ("See all", "Visit calendar", "Team inbox", layout toggles, Mine/Team, List/Calendar, report bars and table numbers, "← Leads", admin "Open", import "Download rows", saved-view delete) | 16–30 px tall | 44 px tap areas |
| 12 | Leads | A stray divider showed under the chips when there were no saved views | Shown only next to saved views |
| 13 | Workflow editor and test run | "Send … on whatsapp, falling back to sms" | "on WhatsApp, falling back to SMS" |
| 14 | Routing rule form | "hold Ctrl to pick several" on a phone | "pick one or more; Ctrl or Cmd on a computer" |

A regression introduced during this pass and fixed before commit: a `min-width` on tabs let the inbox and lead phase tabs shrink
over each other; the audit now has an overlap check that catches this.

Test-script changes: `crm-lib.mjs` takes `WIDTH` (390 runs a script the way a phone sees it); `crm-e2e.mjs` opens the public form at
that width; `crm-e2e-admissions.mjs` uses the "Move to" select on a phone and waits for the year picker after rollover (it raced);
new `crm-e2e-phone.mjs` and `crm-qa.mjs`.

## Results (final run on the last build)

* `pnpm lint`: i18n OK (1392 keys × 3 languages). `pnpm --filter @autoed/crm-server lint`: clean.
* `pnpm typecheck`: all packages done, no errors.
* `pnpm test:crm` (own database, `AUTH_PROVIDER=dev AUTH_JWT_SECRET=x`): 118 passed, 5 skipped (including the new escalation test).
  Without `AUTH_PROVIDER=dev` two existing tests fail by design (they expect the dev sign-in).
* `pnpm --filter @autoed/web build`: compiled successfully.
* `crm-e2e.mjs`: 30/30 at 1280 and 390. `crm-e2e-admissions.mjs`: 22/22 at 1280 and 390. `crm-e2e-phone.mjs`: 21/21.
  `crm-shots.mjs`: 235/235. `crm-qa.mjs`: 193/193, 0 sideways, 0 failed API calls, 0 overlaps, 0 contrast failures.

## Remaining (not fixed)

* **Designer (other stream, `/designer` and `packages/shared` i18n)**: the CRM plan preview shows raw keys to a head of school:
  `first_response`, `When: sla_breach`, `Alert admission_head`, "Affects 0 staff in these roles: admission_head". With fix 2 the
  alert now reaches the Group Admin, but the preview still says 0 people are affected.
* **Seed**: the brief calls `meera@demo.test` the admission head, but `crm-seed.mts` gives her the Counsellor role and no one holds
  Admission Head. The round-robin counsellors have a daily capacity of 25, so after a few e2e runs new enquiries fall back to the
  Group Admin (the admissions script then fails its routing check; raise `crm.counsellor_settings.daily_capacity` on a reused demo).
* Tap targets still under 44 px at 390: Kanban/table checkboxes are 24 px (WCAG 2.2 AA minimum, not the 44 px AAA size);
  task calendar entries (26 px, dense month grid).
* Wide tables (roles matrix, seats, sources, team) scroll sideways inside their card on a phone; the page itself never does.
  On the application page the decision, documents and payments come after the long answer form on a phone.
* Routing rule "To" multi-select clips long names at 1280 (native list box, 97 px wide in its grid cell).
* "← Leads" on the family page goes to the unfiltered list, not back to the filtered view the user came from.
* The selected inbox / phase tab is not scrolled into view on a phone ("All" sits off screen to the right).
* Campaign results show "Delivered 0" for email sends: the simulated email provider reports sent, never delivered.
* The public form drops a submission made within 2 seconds of the page loading (bot check) without telling the parent; a fast
  autofill on a phone could hit it.
* `crm-e2e-admissions.mjs` timed out on a `waitForSelector` twice at 1280 (once while the shared machine ran out of memory);
  it could not be reproduced in five reruns. Its Kanban step also failed once when the reused demo had no Connected card left;
  it now takes a New card then.
* Visits "Coming up" chips are 36 px tall on a phone.
