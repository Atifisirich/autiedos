# QA pass: AutoEd OS and the AI designer at phone width

First click-through of the OS, the AI school designer (`/designer`), custom registers (`/records`) and the product
landing page in a real browser, the way a school would use them on a phone. Screenshots were taken but are not committed.

## How it was tested

* Own database `qaos` (`pnpm i18n:build && pnpm db:reset` with `DATABASE_URL=postgres://postgres@localhost:54322/qaos`,
  `AUTH_PROVIDER=dev`), OS demo school only (no CRM / ERP demo schools in this database).
* `next dev` on port 4210 for the designer and other mock-AI journeys (a production build refuses the mock AI), then
  `pnpm --filter @autoed/web build` + `next start` on port 4211 for the crawls and the smoke test.
* Playwright with Chromium (`/opt/pw-browsers/chromium-1243`), `deviceScaleFactor: 1`, `isMobile` + touch at
  **390 x 844**, and desktop at **1280 x 800**. Google Fonts blocked (hermetic), so Hindi / Telugu render with fallback glyphs.
* Users: `principal@demo.school`, `chairman@demo.school` (two branches), `deepa.teacher9@demo.school` (teacher),
  `coordinator@demo.school`.
* A crawler opened 46 screens per user and recorded page errors, console errors, HTTP 4xx / 5xx, raw i18n keys in the
  page text, horizontal overflow (`scrollWidth` > viewport, and which element sticks out) and every visible control
  smaller than 44 px. Runs: 4 users x 46 screens at 390 px (en), 4 x 26 at 1280 px, 2 users x 26 screens in Hindi and
  in Telugu at 390 px.
* Journeys clicked through end to end at 390 px:
  * **Designer** (chairman): landing page -> designer link; the four standard prompts (teacher absence, opening
    checklist, purchases above 25,000, hostel visitor log) each planned and previewed; try on sample data; publish
    ("Published as version N. It is live now."); History -> Open -> Undo ("Undone. The settings are back to how they
    were.", checked in the database: the notification rule is soft-deleted again); Templates; My school (explain).
  * **Registers** (principal): `/records` -> New register -> name, two fields (text, number) -> Create -> add two
    entries -> back to the list.
  * **Teacher** (Deepa): My Day, check in, apply for leave, student attendance, lesson plan form, tasks, helpdesk form,
    the side menu; later opens the task the principal gave her and marks it done (note dialog).
  * **Principal**: leave screen, new task assigned to Deepa, approvals, substitution, new circular, timetable versions,
    reports, exams and question papers.

## Fixed (26)

| # | Where | Before | After |
|---|---|---|---|
| 1 | OS header, phone | Name and "Sign out" wrapped to a second row: a 100 px header on every screen | One row (menu, product, branch, language, inbox); name and sign out are at the bottom of the menu |
| 2 | Tap targets, phone | Buttons 32-40 px, selects 36 px, inputs 40 px, menu items 40 px, small links | `TOUCH_TARGETS` (`components/shell/touch.ts`) on the OS shell, designer, registers and landing page: 44 px below the md breakpoint, desktop unchanged. Small controls per OS screen at 390 px went from 7-26 to 0-2 (left: checkboxes inside 44 px labels, file inputs) |
| 3 | Settings (and any page with a wide table in a grid) | Page 507 px wide at 390: grid items size to their content, so the devices table pushed the page sideways | `grid-cols-1` on 32 responsive grids in OS, designer and registers: wide tables scroll inside their card |
| 4 | Settings > Signed-in devices | Raw user agent ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit...") | "Chrome · Linux" |
| 5 | Timetable, class log, incidents, observation, lesson plans, student attendance | "Class 6 Class 6 A" | "Class 6 A" (`sectionLabel` in `lib/lookups.ts`) |
| 6 | My Day | "1 approvals waiting for you" | "Waiting for your approval: 1" (en / hi / te) |
| 7 | Register builder | An unnamed field showed the technical key "field" in "Title of each entry" and "Columns"; "Short code" unexplained | "Field 3 (no name yet)"; hint "Used in web links. Filled in from the name; cannot be changed later." |
| 8 | Registers header, phone | Three rows (switcher; school; nav + language + sign out) | Two compact rows |
| 9 | Designer preview | Role keys (`academic_coordinator`), event keys (`absence.extended__family`), channel keys (`whatsapp, inapp`), form field keys (`exam_week = yes`), the English block name in Hindi / Telugu, "(after 0 days)" | The school's role names (server adds `preview.role_names`), translated channels and block names, field labels, "Absence extended (parents)", "(straight away)" (`components/designer/humanize.ts`) |
| 10 | Designer, try on sample data | `A request with {"days":3,"exam_week":"yes"} goes to: academic_coordinator → principal`, and "goes to: -" | "A request with Days absent: 3, During exam week: yes goes to: Academic Coordinator → Principal"; "... needs no approval" |
| 11 | Designer History / Templates tabs | Blank page while loading (looked broken on a slow phone) | "Loading..." |
| 12 | OS header, user with two branches (chairman) | Every OS screen 539 px wide at 390 (branch picker did not shrink) | The branch picker shrinks and truncates |
| 13 | 11 OS screens (attendance, student attendance, timetable, substitution, duty, class log, lesson plans, tasks, reports) | "Today" was the UTC date: before 05:30 IST screens opened on yesterday | `localToday()` (`lib/today.ts`) |
| 14 | My Day, phone | Check-in card below 10+ timeline rows | Check-in and "At a glance" first on phones |
| 15 | Settings > Notifications | `event.absence.extended` (event added by the designer) | "Absence extended" |
| 16 | AI credits | `aiAction.designer_plan` | "AI school designer plan" |
| 17 | Report opened without permission | Permission message plus an endless "Loading..." | Permission message only |
| 18 | Registers | After creating a register or an entry, Back went to the filled form (easy to save twice) | Back goes to the list |
| 19 | Check-in | Refused location, being off campus or a school without a location all showed "Something went wrong"; nothing said a selfie and location would be asked | Clear messages (en / hi / te) and a one-line hint under the button |
| 20 | Leave apply | "1 days · balance after: 9" with 9 days left | "Days: 1 · balance after this request: 8" |
| 21 | Student attendance | The class teacher picked their own section every morning | Their class-teacher section is preselected |
| 22 | New task | "Save" sat on the same line as the "Repeats" checkbox | Own line |
| 23 | Every OS screen, phone | The floating help button covered the last row (settings' "Receive" column, buttons at the end of forms) | Bottom padding |
| 24 | Designer header, registers list | "All products" and "New register" links under 44 px | 44 px on phones |
| 25 | `apps/web/e2e/smoke.mjs` | The Hindi and Telugu passes looked at English screens: the app applies the profile language from `/me`, not localStorage | Sets the profile language for each pass and puts it back |
| 26 | Inbox (all languages) | After real use (task accepted / verified, request approved, question paper approved) the inbox showed `notif.task.accept`, `notif.approval.approved`, `notif.paper.approved`: 19 notification titles built as `notif.<area>.<action>` had no text | Texts for task (complete, accept, decline, block, not done, verify, reopen, cancel), approval (approved, not approved, sent back), helpdesk (assigned, resolved, reopened), question paper (approved, sent back, for your review) and syllabus (behind, far behind) in en / hi / te. Titles are translated when the notification is written, so rows written before the fix keep the raw key |

Server: `packages/server/src/designer/service.ts` (role names in the preview and sample run); test
`packages/server/test/designer.test.ts` and `apps/web/e2e/designer.mjs` now expect role names instead of keys.

## Not changed (remaining)

* **Tables stay on "Loading..." after an API error** on many OS screens (`Table` / `AutoTable` in `components/ui.tsx`
  cannot see the error). Fixed for reports only: `components/ui.tsx` is shared with the CRM, ERP portal and admin screens.
* **Admin screens on a phone**: Setup > Roles (a permission matrix of about 200 checkboxes) and Setup > Settings lists
  work but are desktop screens; fine for a principal on a laptop, cramped on a phone.
* **Assigning a task to people** uses a native multi-select of every staff member: works with the phone's picker, but a
  searchable picker would be kinder for a school with 100+ staff.
* **Register builder**: an extra empty field blocks saving with only the browser's own "fill in this field" bubble.
* **Designer**: free text written by the AI (summary, reasons, "AutoEd needs to know" notes) stays in English in Hindi /
  Telugu; undo is one click without a confirmation (by design: every version can be undone).
* **Leave approval**: the first step is the applicant's manager, so a principal does not see a teacher's leave until
  step 2, and the Leave screen has no "to approve" tab (approvals live in Approvals). Working as configured, but a
  principal may look for it on the Leave screen.
* My Day lists overdue tasks under "Any time today"; Settings > devices shows the raw platform ("web", "android").
* Not exercised: real check-in (needs a camera and location; the file chooser cannot be driven headless), timetable
  drag-and-drop editing on a phone, lesson plan AI generation (the dev server was killed by the machine's memory limit
  during the crawl; the production build refuses the mock AI), the designer's CRM / ERP paths (no CRM / ERP demo school
  in `qaos`; `designer.mjs` was updated, not run).
* Environment: under load from other agents the shared Postgres cluster answered "out of shared memory" twice
  (`GET /api/os/me` 500); not an application bug.

## Check results

Branch `qa-os-phone`, database `qaos`:

* `pnpm i18n:build && pnpm db:reset`: OK. `pnpm lint`: OK (1400 keys, 2868 catalogue entries x 3 languages).
  `pnpm typecheck`: OK. `pnpm --filter @autoed/web build`: OK (3 warnings, none in the files of this pass).
* `pnpm --filter @autoed/server test`: 7 of 8 files pass (138 tests, 6 skipped, including the designer tests);
  `test/gemini.test.ts` fails on the branch as it was before this pass (it expects the seeded `ai_models` row to hold
  `PLACEHOLDER` ids, which the "real model ids" commit replaced). Not touched here.
* `apps/web/e2e/smoke.mjs` against the production build: `smoke OK: 2 users x 3 languages x 47 screens`, now really in
  Hindi and Telugu. Run it on a freshly reset database: the server tests leave inbox rows written before fix 26.
* Crawls at 390 and 1280 px after the fixes: no page errors, no console errors, no 5xx, no raw keys, no sideways
  scroll; the only 4xx are a teacher opening Setup or a management report by URL (403, shown as "You do not have
  permission"). `apps/web/e2e/designer.mjs` not run (needs the CRM and ERP demo schools).
