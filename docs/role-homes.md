# Role-based home screens

`/os/home` (OS, "Home" in the nav, and "Today at school" on the product landing) shows each signed-in person the cards
for their role. `/parent` is the parent web view. Screenshots: `docs/design/role-homes-*.png` (390 px and 1280 px).

## Who sees which card

The layout is decided in one place, `homeLayout()` in `packages/shared/src/home.ts`, from the person's permission
ranks (`app.can` levels: 1 own .. 6 group), whether they teach, the org's products and the branch module flags.
A card is shown only when **all** of these hold: one of the person's personas lists it, the org has the card's
product (`core.subscriptions` active/trial/past_due), its OS module is on, and the person has its permission.

| Persona | Rule | Cards |
| --- | --- | --- |
| Principal / management | reports.view = 6, or staff_attendance.view ≥ 5 and approvals.approve ≥ 5 | attendance by branch, substitutions today, pending approvals, lessons behind pace, fees overdue (ERP), admissions funnel (CRM) |
| Coordinator | lesson_planner.approve ≥ 4 | plans to review, pacing risk by subject, approvals, substitutions |
| HOD | lesson_planner.approve = 3 | plans to review, pacing risk by subject, approvals |
| Teacher | teaches a period | today's periods, my substitutions, lesson plan of the day, reflections, marks to enter (ERP) |
| Staff | otherwise | approvals |

A person can hold several personas (the demo principal is Management + Coordinator); sections are
"Your school today", "Plans and pacing", "Your teaching today".

## Where the numbers come from (no new queries of record)

- `GET /api/home` (OS server, `packages/server/src/services/home.ts`): one RLS transaction. Attendance numbers are the
  dashboard drill metrics (`metricRows` in `reports.ts`), so a tapped number opens `/dashboard/drill/:key` and the list
  has exactly that many rows. Periods/substitutions reuse `myDay`, plan of the day/reflections reuse `reflectToday`,
  pacing reuses `pacingOverview`, approvals and plan reviews use the approvals/planning tables under RLS.
- `GET /api/home/erp?cards=fees_due,marks_to_enter` (`apps/web/app/api/home/erp/route.ts`): reads the ERP through its
  own Data API as the signed-in person (`erp_token`, `getCtx`, `ctx.can('fees')`). It answers `{linked:false}` unless
  the ERP session belongs to the same user as the OS session; the card then offers "Sign in to the ERP".
- Admissions funnel: the CRM's own `GET /api/crm/reports` with the year/branch picked in the CRM header
  (`crm_prefs`), so the card and `/crm/reports` show the same numbers.
- Parent: the portal session (`PortalProvider`) and the shared loaders in `@autoed/shared/erp-portal`
  (`loadDirectory`, `loadFees`, `loadMarks`, `loadCirculars`); RLS limits rows to the parent's linked children.

## Known limits

- ERP cards need an ERP sign-in for the same person (separate session today).
- `/erp/signin` only returns to `/erp/...` paths, so a parent signing in from `/parent` lands on `/erp/parent`.
- Hindi and Telugu strings (`packages/shared/src/i18n/source/10-role-homes.txt`) need a native-speaker review.

## Tests

- `packages/shared/test/home.test.ts`: persona and card rules.
- `packages/server/test/role-homes.test.ts`: per-role cards, numbers equal their drill-downs, product grant/suspend/
  revoke, module flag off, teacher home equals My Day, org isolation.
- `apps/web/e2e/role-homes.mjs` (Playwright, demo logins from `docs/staging.md`):

```sh
DATABASE_URL=postgres://postgres@localhost:54322/<db> pnpm db:reset
cd apps/web
DATABASE_URL=postgres://postgres@localhost:54322/<db> CRM_DATABASE_URL=postgres://crm_server@localhost:54322/<db> npx tsx e2e/role-homes-fixture.mts
NEXT_PUBLIC_AUTH_PROVIDER=dev NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3750 NEXT_PUBLIC_SUPABASE_ANON_KEY=portal-e2e-anon-key npx next build
DATABASE_URL=... CRM_DATABASE_URL=... AUTH_PROVIDER=dev NEXT_PUBLIC_AUTH_PROVIDER=dev AUTH_JWT_SECRET=<32+ chars> ERP_DATA_API_URL=http://127.0.0.1:3749 npx next start -p 3811
BASE_URL=http://localhost:3811 DATABASE_URL=... node e2e/role-homes.mjs
```

The script starts PostgREST (3749) behind the dev auth gateway (3750) itself (`e2e/portal-stack.mjs`).
