# QA pass: ERP staff screens and the parent / student / driver portals (phone and desktop)

Done 2026-12-03 on branch `claude/confident-ritchie-qs7c7g` (worktree branch merged into it), own databases `qaerp` (ERP demo school,
`ERP_DEMO_DOMAIN=erp.demo.school`), `qaerp_s` (demo school on `@demo.school` for `erp-smoke.mjs`) and `qaerp_t` (platform tests).
Playwright + Chromium at **390x844** (phone, touch) and **1280x800**. The QA scripts live outside the repository (scratchpad);
what they did and found is below.

## How it was run

* `pnpm db:reset:platform`, `seed-erp-demo.mjs`, `seed-erp-demo-extras.mjs`.
* Staff Data API: `POSTGREST_PORT=4402 node scripts/erp-dev-postgrest.mjs`. Portal Data API + dev auth shim:
  `PORTAL_STACK_PORT=4413 PORTAL_PGRST_PORT=4412 PORTAL_PGRST_ADMIN_PORT=4414 PORTAL_AUTH_ROLE=qaerp_portal_auth node apps/web/e2e/portal-stack.mjs`
  (the port and role variables are new in this pass: database roles are cluster-wide, so parallel stacks need their own authenticator
  role, and the admin port no longer has to be `port + 100`).
* One `next dev` on 4420 serving both (`ERP_DATA_API_URL=http://127.0.0.1:4402`, `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4413`).
  Staff journeys need `next dev`: the ERP dev sign-in is off in a production build.

## What was tested

* **Every staff screen** (73 paths incl. 360, receipt, report card, payslip, `/erp/x/*`) as admin, principal, class teacher and
  accounts at 390x844, and as admin at 1280x800: HTTP status, console errors, page errors, 4xx/5xx of the page's requests, sideways
  scroll, tap targets under 44 px, screenshots.
* **Staff journeys** (phone unless noted): fee structure (plan, instalment, raise demands) -> counter collection by cheque ->
  receipt -> cheque deposited / bounced with charge (receipt reversed) -> cash collection -> reversal request -> principal approval;
  defaulters -> remind; concession request on the student 360 -> principal approval; marks grid entry -> mark complete; report cards
  generate -> reviewed -> principal sign-off -> publish; teacher leave from "My leave" -> principal approval; geo check-in; staff
  attendance register; payroll compute -> payslip (desktop, HR); expense -> approval -> pay (voucher); library issue; canteen sale;
  visitor check-in; helpdesk request; announcement to one section; Collections report CSV; admin settings save; automations "Run now";
  teacher refused counter / accounting / payroll / reconciliation / users; teacher opening another person's payslip -> not found.
* **Designer** (`/designer`, ERP admin, phone): "fee concession above 10% needs director approval" previewed, published (the
  `erp.approval_rules` row is live), undone; the fee reminder ladder planned, published (`erp.automations` with days and repeat),
  undone; templates tab. No sideways scroll, no errors.
* **Parent portal** as `parent@erp.demo.school` at 390x844 through the real sign-in (e-mail + code): all 13 screens; report card,
  QR and the public verify page; fees -> pay selected -> mock checkout -> receipt; leave request -> class teacher approves -> parent
  notified; early pickup -> class teacher approves -> code shown -> security verifies the code at the gate desk; new message -> the
  teacher sees it in the parent inbox; PTM: admin opens slots -> parent books; Hindi and Telugu (home, fees, more: no raw keys, no
  sideways scroll); child switcher with two children.
* **IDOR** (parent token and URL edits): another child's `fee_demands`, `receipts`, `report_cards`, `student_wallets`,
  `gate_passes`, attendance marks, `students`, `student_sensitive` -> 0 rows; `open_report_card`, `create_payment_order`,
  `portal_results`, `portal_directory`, `request_gate_pass` for another child -> 403; editing `/erp/parent/academics/report/<id>`,
  `/fees/pay/<id>`, `/messages/<id>` to another family's ids shows nothing of theirs; staff URLs (`/erp/receipt/<id>`, `/erp/fees`,
  `/erp/students/<id>`) send the parent to the staff sign-in.
* Student and driver flows: `portal-all.mjs` (results below); the demo driver opens `/erp/driver` and is told no route is assigned.

## Bugs found and fixed (before -> after)

1. **Multi-button forms lost the pressed button** (critical). The server action got the form without the clicked button's
   `name`/`value`. Cheques: "Deposited"/"Cleared" wiped the cheque status to empty, "Bounced" did nothing. **Approvals: "Reject"
   approved the request** (`decision ?? 'approve'`). Same for report-card review/sign-off/publish, marks status, homework reject
   (published instead), store order status, driver app buttons, automations pause, forms/exams open-close.
   -> `SubmitterField` (staff layout) copies the pressed button into a hidden field before submit; approvals and cheques refuse a missing
   choice instead of defaulting.
2. **Notifications to other users never arrived**: fee reminders, absence alerts to parents, automation nudges used
   `upsert ... on conflict do nothing`, which also applies the read policy of `core.notifications` (own rows only) -> RLS error,
   swallowed; the dues screen still said "Reminder sent". -> `notifyUsers()` (plain insert, duplicates skipped); the reminder says how
   many parents were reached, or that no parent has a login.
3. **Teachers and staff of an ERP-only school could not apply for leave** (RLS error on `core.leave_requests`, OS-only policies);
   **check-in said "Checked in" but saved nothing**; **staff attendance register failed**. -> new `erp.apply_staff_leave`,
   `erp.staff_check_in`, `erp.mark_staff_attendance` (migration `20261203100001`), with the ERP permissions the screens check.
4. **Paying an approved expense failed** ("null value in column credit") and left a voucher without lines; **payroll lock** had the
   same bug for the salary voucher. A bulk insert fills a key missing in one row with null. -> every voucher line carries debit and credit.
5. **Parent leave requests went nowhere**: no staff screen listed `core.student_leave_requests` and a class teacher had no right to
   decide. -> "Leave requests from parents" on the attendance board, `erp.decide_student_leave` (class teacher or leave approver,
   family notified; migration `20261203100002`); roll call pre-marks approved days as on leave.
6. **Early pickup from the parent app never reached the class teacher** (no step list on the request, so only the group admin could
   decide). -> `erp.can_decide_approval` treats a gate pass without steps as a class-teacher step (migration `20261203100003`).
7. **Fee reminder ladder did nothing** (installed or published from the designer, no runtime). -> runs with "Run time-based
   recipes now": the recipe's days around the due date, then every N days, one reminder per family per child per day.
8. **Staff screens on phones**: the Menu button sat above the header on its own row; **Sign out, My account and the branch/year
   filters were unreachable** below 640 px; 10 screens scrolled sideways (tables, filter rows, grid cells); buttons 26-34 px, nav links
   32 px, inputs 14 px (iOS zooms into them); amounts wrapped as "Rs / 12,000". -> menu in the header, drawer with Close, account,
   sign out and filters; tables scroll inside their card; filter rows wrap; grid cells may shrink; 44 px buttons/inputs/links on touch
   screens, 16 px inputs; non-breaking "Rs".
9. **Missing or forbidden records showed the bare Next.js 404** outside the ERP shell. -> ERP "Not found" page with the reason
   and links home.
10. **Bank reconciliation was open to class teachers** (fees view). -> fee collectors and accounting only.
11. **Canteen walk-in with the default "wallet" payment** said "This student has no active wallet". -> asks to choose the student or
    take cash/UPI; empty sale refused.
12. **Parent app header with two children**: school and parent names cut to "De…"/"Mr R…". -> the child switcher takes its own
    row on phones. Academics "Attendance" link made 48 px.
13. "Sent to 1 people", "1 parents reminded" -> singular.

## Database changes (new, additive migrations; nothing existing edited)

* `20261203100001_erp_staff_self_service.sql`: `erp.apply_staff_leave`, `erp.staff_check_in`, `erp.mark_staff_attendance`.
* `20261203100002_erp_student_leave_decision.sql`: `erp.decide_student_leave`.
* `20261203100003_erp_gate_pass_class_teacher.sql`: `erp.can_decide_approval` (same body, gate-pass fallback).

All `security definer`, pinned `search_path`, not executable by anon/public (the catalogue tests pass). No platform test was added
for them (`packages/server/test-platform` is outside this pass); the journeys above exercise them.

## Check results

* `pnpm lint`: i18n OK (1392 keys, 2834 entries x 3 languages).
* `pnpm typecheck`: all six packages Done, no errors.
* `POSTGREST_PORT=4411 pnpm test:platform` (database `qaerp_t`): 20 files, 309 passed, 1 skipped.
* `pnpm --filter @autoed/web build`: succeeds (three pre-existing lint warnings: roll.tsx unused disable, layout font, files.tsx img).
* `erp-smoke.mjs` (database `qaerp_s`, `next dev`): 310 page loads, admit / attendance / fee / payroll flows passed.
* `portal-all.mjs` (database `qaerp_p`, ports 44xx via the new variables, fresh production build): all portal e2e scripts passed.
* QA journeys: fees 7/7, cheque 3/3, staff leave/check-in/register 4/4, other staff journeys 13/16 on the last run (the 3 misses are
  re-runs blocked by state the first run created: marks locked after publish, nothing left to pay; all passed on their first run),
  designer 5/5, automations 1/1, portal flows 6/8 on the last run (fees paid off; the pickup DB check read an older request, the pass
  itself was handed over), IDOR 3/3.

## Remaining (not fixed)

* **Role policy question**: class teachers hold `fees: V`, so they can open the fee register, day sheet, cheques, dues and fee
  reports (read-only; counter, accounting, payroll and reconciliation are refused). That is the original role matrix
  (`schema/erp-roles.mjs`); narrowing it is an owner decision.
* Staff tables still need sideways scrolling inside their card on phones (not the page); a card layout for the busiest lists
  (dues, students, receipts) would read better on a phone.
* `core.leave_requests` / `core.staff_attendance` remain "Writer OS" in MAP-TABLES; the ERP now writes them only through the three
  functions above. Record this in DECISIONS if accepted.
* Approved student leave is pre-marked in roll call but not written as `on_leave` marks until the teacher saves the roll (the roll
  call screen leaves on-leave children out of the save, as before).
* The fee ladder's `call_task_at` (call the family after N days) has no task list to write to; it is ignored.
* The demo driver has no route assigned in the seed, so `/erp/driver` on the demo school only shows "No route is assigned".
* Report cards: once published, marks lock; re-running the marks journey needs a new assessment.
* Not checked on real devices: geofenced check-in, offline roll call queue, PWA install, driver GPS.
