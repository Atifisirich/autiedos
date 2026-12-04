# Staff app (mobile/)

Expo SDK 52 / React Native 0.76.9 app for teachers and staff, built like the parent app (mobile-parent/): same
`.npmrc` hoisting, `metro.config.js` (monorepo watch folders, RN/browser resolve conditions), `@babel/runtime` and
`query-string` pinned, EAS `preview` profile that builds an installable APK.

Every screen calls the one OS API (`/api/os`, same routes as the web app); the request bodies are checked on the phone
with the shared zod schemas (`lessonReflectionSchema`, `leaveApplySchema`), and all rules stay on the server.

| Screen | API |
| --- | --- |
| Sign-in (code by SMS/e-mail, or password; demo e-mail when `EXPO_PUBLIC_AUTH_PROVIDER=dev`) | `POST /auth/otp/start`, `/auth/otp/verify`, `/auth/password` (the server checks with Supabase Auth, rate limits, lockout); `/auth/password/change` when the school forces a new password |
| Today: check in/out, timetable, substitution alert, per period: mark attendance, lesson plan, reflect | `GET /my-day`, `/planning/reflect/today`, `/substitution/offers/mine`, `POST /attendance/check` |
| Mark attendance (offline outbox) | `GET /student-attendance/sections`, `/student-attendance/roster`, `POST /student-attendance` |
| Cover: accept/decline substitution requests, cover periods, delivered hand-back | `/substitution/offers/:id/respond`, `/planning/cover/mine`, `/planning/cover/:id/delivered` |
| Lesson plan of the day (read only, also the cover plan) | `GET /lesson-plans/:id` |
| 20-second reflection (offline outbox) | `POST /planning/reflections` |
| Leave: balances, preview, apply, my requests; approvals waiting for me | `/leave/balances`, `/leave/preview`, `/leave`, `/leave/mine`, `/approvals?view=pending_me`, `/approvals/:id/action` |
| Inbox (notifications), push registration | `/inbox`, `/inbox/read`, `POST /devices` |
| Menu: language, large text, tasks, sign out | `PATCH /me`, `/tasks` |

Strings: `packages/shared/src/i18n/source/10-staff-app.txt` (en/hi/te) plus existing web keys.

## Run, test, build

```bash
pnpm install
pnpm --filter @autoed/mobile typecheck
pnpm --filter @autoed/mobile test                     # joining today's data, form bodies, error texts
cd mobile && npx expo export --platform android       # JS bundle check without a device
EXPO_PUBLIC_API_BASE=https://<server>/api/os pnpm --filter @autoed/mobile start
cd mobile && eas build --profile preview --platform android   # APK
```

The server address is `extra.apiBase` in `app.json` (`https://app.autoed.in/api/os`), overridable with
`EXPO_PUBLIC_API_BASE` at build time (e.g. an `env` entry in the `preview` profile of `eas.json`). The staging preview on
Vercel is behind Vercel Authentication, so a phone cannot call it until a public deployment (or a protection exception
for `/api/os`) exists.

Expo project: slug `autoed-staff`, owner `digivate`, Android package `in.autoed.staff`. It needs its own EAS project
(never the parent app's id). Once created (`cd mobile && eas init`), `extra.eas.projectId` goes into `app.json`; push
registration starts working then (it is skipped while the id is missing).
