# Security review before go-live (plan section 8, "manual before go-live")

Date: 2026-12-03. Scope: the merged platform (core / os / crm / erp schemas, RLS, product database roles, the web app with the
OS, CRM, ERP, admin, designer, records and portal routes, the ERP and portal Data API path, session tokens, Supabase Auth
login, the AI designer, compliance tooling). Method: code reading plus reproduction on a **local** Postgres 16 (database
`secrev`), a local PostgREST 12.2.3 on port 4520 called with signed JWTs, and the built app (`next start`, port 4530).
Nothing in the cloud (staging or production) was touched.

## Summary

| Severity | Found | Fixed | Open |
|---|---|---|---|
| High | 4 | 2 (SEC-01, 02) | 2 (SEC-04 upgrade, mitigated; SEC-05) |
| Medium | 7 | 5 (SEC-06, 07, 08, 09; SEC-03 in part) | 3 (SEC-03b, 18, 21) |
| Low | 10 | 5 (SEC-10, 11, 12, 15; SEC-14 in part) | 5 (SEC-13, 16, 17, 19, 20) |
| Info | 4 | - | notes (SEC-22..25) |

The database layer held up well: tenant and family isolation, product isolation and the security-definer functions are
in good shape (details under "Verified, no finding"). Most findings are at the edges: sign-in configuration, file paths,
HTML rendering, and the dependency versions.

## Findings

Status "fixed" means a code or migration change in this branch with a regression test; "open" means it needs a design
decision, an upgrade or an owner action, and is in the checklist below.

| ID | Sev | Finding | Evidence | Status | How to verify |
|---|---|---|---|---|---|
| SEC-01 | High | The email-only dev sign-in (anyone signs in as anyone, platform admins included) was honoured on **any** deployment with `AUTH_PROVIDER=dev`: `packages/server/src/auth.ts devLogin`, CRM `POST /auth/dev-login` and CRM `dev_create_login` had no production guard (only the provider and the admin console had one). Staging previews run this way on purpose (docs/staging.md), so one copied environment variable would open production. | code: `if (process.env.AUTH_PROVIDER !== 'dev')` was the only check | **fixed**: one rule `devAuthAllowed()` (shared + CRM copy): `AUTH_PROVIDER=dev` and not `VERCEL_ENV=production` and not `AUTOED_ENV=production`, used by every dev path | `packages/server/test/security.test.ts` (dev-login 401 with `VERCEL_ENV=production` / `AUTOED_ENV=production`), `packages/crm-server/test/security.test.ts` |
| SEC-02 | High | Cross-organisation file download through `..`: `downloadUrl` checked `path.startsWith(orgId + '/')` on the raw path, then asked Supabase Storage (service key) to sign `…/object/sign/os-files/<path>`. `fetch` normalises `orgA/../orgB/x` (and `%2e%2e`) to `orgB/x` before the request, so a signed-in user of org A obtains a signed URL for an org B object whose path they know. Same for `fileId`, task attachments, documents. | `new URL('…/os-files/aaaa/../bbbb/x.pdf').pathname` = `…/os-files/bbbb/x.pdf` | **fixed**: `isSafeStoragePath` (no `.`/`..`/empty segments, `\`, `%`, `?`, `#`, control chars) in `downloadUrl`, `fileId`, and inside `signedUploadUrl` / `signedDownloadUrl` / `deleteObject` | `packages/server/test/security.test.ts` SEC-02 (traversal refused, Supabase never called; normal path still signed); `packages/shared/test/security.test.ts` |
| SEC-03 | Medium | Lockout bypass. (a) CRM `POST /auth/session` exchanged a Supabase token for a platform session without `app.login_allowed` (a locked account still got a session). (b) Clients that check the password **directly with Supabase** (`/erp/login`, the family portal, the mobile apps) are never counted by the platform's lockout (5 wrong passwords, 15 minutes) or login log; only Supabase's own rate limits apply. | code reading | (a) **fixed** (423 `account_locked`); (b) **open** (design) | (a) CRM route code; (b) checklist item 4 |
| SEC-04 | High | `next@15.1.12` has published advisories, several High/Critical (Server Components and Server Actions DoS, image-optimizer RCE/DoS, cache poisoning, SSRF in rewrites, a middleware bypass that does not apply because there is no `middleware.ts`). | `pnpm audit`: 10 critical, 43 high, 60 moderate, 9 low (all packages; most are dev-only: vitest, vite, tinypool, expo CLI's tar/xmldom) | **open** (upgrade). Mitigated now: `images.unoptimized: true` (next/image is not used) removes `/_next/image` (404 on the built app) | checklist item 3 |
| SEC-05 | High | Platform admins can open read-write support sessions into any client org, and sign in with a password or OTP only: no MFA, and the admin console session is a stateless 8-hour JWT that cannot be revoked. | `packages/server/src/platform-admin/auth.ts` | **open** (design) | checklist item 5 |
| SEC-06 | Medium | Stored XSS in issued documents (certificates, TC, letters): `{{student_name}}`, `{{parent_name}}`, `{{reason}}` were substituted into the HTML unescaped (names can come from the public admission form), and the page "sanitised" with three regexes that let `<svg/onload=…>`, `<img src=x/onerror=…>`, `jav&#x61;script:` and `<iframe srcdoc>` through, rendered with `dangerouslySetInnerHTML` to staff. | old regex returns `<svg/onload=alert(1)>` unchanged | **fixed**: values HTML-escaped (`fillHtmlTemplate`), allow-list sanitiser that rebuilds every tag (`sanitizeHtml`) | `packages/shared/test/security.test.ts` (10 payloads) |
| SEC-07 | Medium | Open redirect after sign-in: `/login?next=/\evil.example` passed `startsWith('/') && !startsWith('//')`; browsers resolve `/\host` as `//host`. | `new URL('/\\evil.example', 'https://app.autoed.in').href` = `https://evil.example/` | **fixed**: `safeNextPath` | `packages/shared/test/security.test.ts`; other login pages use fixed product prefixes and were safe |
| SEC-08 | Medium | CSRF hardening. Cookie sessions are `SameSite=Lax` (good), but the API catch-alls accept `text/plain` bodies as JSON and sibling subdomains (previews) are "same-site"; `/api/erp/session` allowed login CSRF (an attacker's token planted in the victim's browser). | code reading | **fixed**: cookie-authenticated non-GET requests to `/api/os`, `/api/crm`, `/api/records`, `/api/admin` and `/api/erp/session` are refused when `Origin` (or `Sec-Fetch-Site`) says cross-site; bearer callers unaffected | built app: cross-site cookie POST 403, same-origin and bearer pass; `packages/shared/test/security.test.ts` |
| SEC-09 | Medium | CSV formula injection in ERP exports (payroll bank and statutory files, reports, entity exports): `apps/web/lib/erp/fmt.ts csv()` did not neutralise `= + - @`. CRM, records and compliance exports already did. | code reading | **fixed**: `csvSafeCell` | `packages/shared/test/security.test.ts` |
| SEC-10 | Low | CRM outbound webhooks: any `https://` URL, redirects followed, so an org admin could make the server call internal HTTPS addresses (blind; the status code is shown). | code reading | **fixed**: no IP literals, localhost or internal names, port 443/8443 only, checked at creation and delivery, `redirect: 'manual'` (DNS can still point a public name inward) | `packages/crm-server/test/security.test.ts` |
| SEC-11 | Low | `erp.assessment_status(p_org, p_id)` (security definer, schema `erp` is on the Data API) answered for any org. | Data API: org A parent `POST /rpc/assessment_status {org B, id}` -> `200 "open"` | **fixed**: migration `20261129000001_platform_security_fixes.sql` | `test-platform/security-fixes.test.ts` |
| SEC-12 | Low | `app.rate_limit_hit` and `app.login_allowed` were executable by `authenticated`: a user could bump `login:id:<someone's e-mail>` and lock them out. Not reachable today (`app` is not on the Data API). | catalogue query | **fixed** (revoked from `authenticated`) | `test-platform/security-fixes.test.ts` |
| SEC-13 | Low | `erp.org_exists(p_org)` tells any signed-in user whether an org id exists. | Data API -> `200 true` | open (accepted: random UUIDs, boolean only) | - |
| SEC-14 | Low | No HSTS and no CSP. | `next.config.mjs` | **fixed** in part: HSTS (1 year, no `includeSubDomains`), CSP `frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'`. A script/connect CSP is **open** (needs nonces; the portal calls Supabase from the browser) | `curl -I` on the built app |
| SEC-15 | Low | The cron secret was compared with `!==`. | code | **fixed** (`timingSafeEqual`, refused when unset) | `packages/server/test/security.test.ts` |
| SEC-16 | Low | Consent ledger: `app.compliance_record_consent` / `compliance_consent_status` accept any member of the org with any product (a parent could record consent for another family's number). Not reachable from the Data API (`app` not exposed); only via server code that passes staff claims. | code reading | open (hardening: restrict to staff, give the portal its own internal path) | - |
| SEC-17 | Low | `crm.*` definer functions with weak caller checks: `sync_role_permissions(p_org, …)` has none, `wallet_post` lets any CRM user with leads view post a debit, `push_tokens(p_user)` returns a colleague's device tokens, `audit_event` takes free text. The `crm` schema is not on the Data API, so only `crm_server` code reaches them. | code reading | open (hardening: revoke from `authenticated`, add checks) | - |
| SEC-18 | Medium | `DATABASE_SSL=true` connects with `rejectUnauthorized: false` (no certificate check to the Supabase pooler), in the OS, CRM and ERP pools. | `packages/server/src/db.ts`, `packages/crm-server/src/db.ts` | open | checklist item 8 |
| SEC-19 | Low | `AUTH_JWT_SECRET` has no minimum length, signs OS and admin sessions and is the fallback storage signing secret; without it a fixed dev secret is used outside `NODE_ENV=production`. | `auth.ts`, `platform-admin/auth.ts`, `adapters/channels.ts` | open | checklist item 7 |
| SEC-20 | Low | Several rate limits are in memory per instance (CRM session and dev-login, AI calls, `/api/erp-portal/verify`), which is weak on serverless. Login, OTP and password change use the database limit. | code | open | - |
| SEC-21 | Medium | Other dependency advisories reachable at run time: `zod` 3.25 (memory DoS on oversized collections, used to validate every request), `sharp`/`postcss` via Next, `katex`, `@supabase/auth-js`. Dev-only: vitest, vite, tinypool, esbuild, expo CLI (tar, xmldom). | `pnpm audit` | open | checklist item 3 |
| SEC-22 | Info | OS "view as" (read-only) runs requests as the school's director identity rather than the support user (designer RM sessions use their own identity, as decision 57 asks). Start and end are audited. | `api/index.ts` dispatch | note | - |
| SEC-23 | Info | Business rules to confirm: `erp.pos_sale` takes prices from the client; `erp.wallet_topup` credits a wallet without a payment record; a parent can submit a linked learner's online test. Staff-only and audited. | function bodies | note | - |
| SEC-24 | Info | `/api/os/sync` replays sub-requests and can contain `/sync` again (request amplification for a signed-in user). | `api/index.ts` | note | - |
| SEC-25 | Info | Secrets: nothing found in the tree or git history except the intentional ones (Supabase **publishable** key in `mobile-parent/app.json`, Razorpay test fixtures `rzp_test_abc123` in unit tests, local-only e2e passwords in `apps/web/e2e/shell.mjs`). `.env*` is ignored; `.env.example` holds placeholders. The Gemini key is sent only in the `x-goog-api-key` header and never logged or returned; DECISIONS 60 notes it was pasted in chat. | `git log -p --all` pattern scan | note (rotate the Gemini key) | checklist item 6 |

## Verified, no finding

* **Security definer functions (248)**: every one pins `search_path = ''`; none is executable by `PUBLIC` or `anon`; 140 are
  executable by `authenticated`, and the ones in Data-API schemas (`core`, `erp`) all derive the org from
  `app.current_org_id()` and check product, role or learner link (reviewed one by one; SEC-11/13 were the exceptions).
  Dynamic SQL only interpolates `%I`-quoted identifiers or catalogue-derived predicates; the free-`where` helper
  (`app._compliance_count`) and `compliance_read_rows` are not executable by request roles.
* **RLS**: per-user probe of every table in `core, erp, crm, os, audit, billing, private, storage` (rows visible and rows of
  a foreign org) for a parent, a student, a guardian, a driver and an OS-only teacher: zero foreign-org rows; a parent sees
  only their own child's rows; an OS-only teacher sees no ERP/CRM rows (`crm.staff_v` returns core staff names with null CRM
  columns). Views are `security_invoker`. Audit rows of payroll and health tables are redacted.
* **Data API (PostgREST 12.2.3, real JWTs)**, 26 calls: another family's fee demand, student, health record, gate-pass OTP,
  results and payment order: empty or 403; an org B admin reading or patching org A rows by id: empty; staff-only RPCs
  (`collect_fee`, `wallet_topup`, `verify_gate_pass`, `submit_approval` of staff types, `setup_org` for another org) refused
  for parents; `anon`: permission denied on `core` and `erp`. The repository's own `postgrest.test.ts` ran (8/8) with the
  binary instead of being skipped.
* **IDOR on `:id` routes**: OS and records routes run as the product role with the user's claims (RLS decides); CRM routes
  that switch to the org's automation user (`asSystem`) first load the record **as the person** (`onEnquiry`, visits, tasks,
  documents, payments, campaigns, households); every org id comes from the session, never from the request. ERP pages and
  the payroll/tally/search routes use the caller's own token (RLS). The mock payment route checks the order through the
  caller's own Data API read and is off unless `ERP_PAYMENTS_PROVIDER=mock`.
* **AI designer**: output is a changeset of catalogue blocks validated by zod and per-block checks; it is applied with the
  actor's own claims under RLS, so a prompt cannot reach another org or exceed the actor; `setup`/`admin` permissions,
  `group_admin` and the portal role are excluded from the permission blocks; nothing is live until published. Names, phones
  and e-mails are filtered before the provider. Production refuses Gemini unless paid, or free with the explicit owner ack.
* Webhook signatures (Meta) use the raw body; the public document check is rate limited and returns only public fields.

## Not covered

* Supabase-side settings (Auth rate limits, CAPTCHA, MFA, Storage bucket policies on the real Storage API, the security
  advisor T12, exposed schemas in the dashboard): need the project; not touched.
* Mobile apps (`mobile`, `mobile-parent`) beyond the secrets scan; payments with a real gateway (Razorpay webhooks are
  covered by unit tests only); Meta/WhatsApp, e-mail and push providers.
* A full browser-driven XSS sweep of every screen (React escapes by default; only the three `dangerouslySetInnerHTML`
  sites were found and reviewed) and every one of the ~400 CRM/OS route handlers line by line (sampled, plus the patterns
  above).
* Denial-of-service and load; prompt-injection testing against the live Gemini model (the mock was used).

## Pre-go-live checklist for the owner

1. Production environment: **no** `AUTH_PROVIDER` / `NEXT_PUBLIC_AUTH_PROVIDER`, `ERP_AUTH_PROVIDER` or
   `ERP_PAYMENTS_PROVIDER=mock`; set `AUTOED_ENV=production` (the dev sign-in is then refused even off Vercel). Never load
   real client data into a deployment that has the dev sign-in (staging previews do).
2. Separate the staging and production Supabase projects and secrets; the staging demo password and dev sign-in must not
   exist in production.
3. Upgrade `next` to the latest 15.5.x patch (>= 15.5.29 at the time of the audit) and `zod`, then re-run `pnpm audit`;
   keep `images.unoptimized` unless next/image is adopted.
4. Lockout for direct Supabase sign-ins (SEC-03b): either route every password sign-in through `/api/os/auth/password`
   (counted and logged) or turn on Supabase Auth rate limits and CAPTCHA for the password grant.
5. Platform admins: enable Supabase MFA and require `aal2` in the admin console and for support sessions; shorten the admin
   session or make it revocable (SEC-05).
6. Rotate the Gemini key (it was pasted in chat) and move to `GEMINI_TIER=paid` before real school data.
7. Generate `AUTH_JWT_SECRET`, `STORAGE_SIGNING_SECRET`, `CRON_SECRET`, `APP_SECRET` as 32+ random bytes, distinct values.
8. Database TLS: provide the Supabase CA and verify certificates (`rejectUnauthorized: true`) instead of `DATABASE_SSL=true`
   alone (SEC-18).
9. Supabase dashboard: exposed schemas exactly `public, graphql_public, core, erp, audit`; never expose `app`, `crm`, `os`,
   `private`, `billing`; run the security advisor (T12); check the Storage bucket policies against the API.
10. Run `POSTGREST_BIN=… pnpm test:platform` (so the Data API suite runs, not skips) and `pnpm --filter @autoed/server test`
    on the release commit.
11. Decide the open hardening items SEC-16, SEC-17 (revoke `crm.*` from `authenticated`), SEC-14 (script CSP), SEC-20.

## Changes in this branch

* `packages/shared/src/security/index.ts` (+ `test/security.test.ts`): `safeNextPath`, `isCrossSiteCookieWrite`,
  `csvSafeCell`, `escapeHtml` / `fillHtmlTemplate` / `sanitizeHtml`, `isSafeStoragePath`, `isPublicHttpsUrl`, `devAuthAllowed`.
* Web: `apps/web/lib/same-site.ts` and the API catch-alls, `/api/erp/session`, ERP documents, `/login`, `lib/erp/fmt.ts`,
  `next.config.mjs`.
* Servers: `auth.ts`, `login/provider.ts`, `adapters/channels.ts`, `services/platform.ts`, `core.ts`, `api/index.ts`;
  CRM `util.ts`, `api/session.ts`, `api/admin.ts`, `core.ts` (+ `test/security.test.ts` in both packages).
* Migration `supabase/migrations/20261129000001_platform_security_fixes.sql` (+ `test-platform/security-fixes.test.ts`).
