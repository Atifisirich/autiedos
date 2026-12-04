# Lesson planning: specialty level

The PRD 6.1–6.3 planner (daily / unit / annual / weekly plans, templates, review, plan bank, coverage, class log) is
unchanged and every existing screen and route still works. This upgrade adds, on top of it: a pacing engine on the real
teaching calendar with a live coverage forecast and catch-up plans; the teach → reflect → adapt loop; materials from one
plan; differentiation by class profile; substitute-ready cover; coordinator review, quality rubric, review SLA, plan-bank
ratings, cross-branch sharing and year-rollover copy-forward; and a coordinator dashboard. All AI goes through the existing
pipeline (`services/ai.ts generate`): credit check and fair use, privacy guard, JSON-schema output, validation + deterministic
repair (≤ 3 attempts), `core.ai_generations` row, wallet charged only on success. The mock provider produces complete,
deterministic output for every new feature, so everything can be demonstrated without Gemini.

## Where things are

| Path | What |
|---|---|
| `packages/shared/src/lesson/pacing.ts` | pure pacing engine: `teachingSlots`, `buildPacingGuide`, `forecastCoverage`, `catchUpOptions`, `curriculumDiff`, `shareByWeight` |
| `packages/shared/src/lesson/quality.ts` | Bloom balance meter, objective-to-assessment alignment, plan-quality rubric (`planQuality`, `weightedQuality`), `qualityIssues` |
| `packages/shared/src/lesson/reflection.ts` | reflection schema, `reflectionSignal`, `signalForPrompt`, `applyWarmUp` (reteach / retrieval warm-up, exact timings) |
| `packages/shared/src/lesson/materials.ts` | material kinds, schema + JSON schema, `validateMaterial`, class profile schema, `groupingSuggestion`, `profileForPrompt`, `draftMaterial` (mock) |
| `packages/shared/src/lesson/specialty.ts` | request schemas and the planning policy schema (`planningPolicySchema`, defaults) |
| `packages/shared/src/lesson/plan.ts` | plan schema extended (additive, optional fields): question / exit-ticket `objectives` + `bloom`, `differentiation.groups/eal/sen`, `board_elements.command_words/learning_objective_codes`, `bilingual`, `warm_up`; `validatePlan(..., { quality })` adds Bloom and alignment checks when asked |
| `packages/server/src/services/planning2/*` | `pacing.ts`, `teach.ts` (reflections, class profiles, v2 plan, insights), `materials.ts`, `cover.ts`, `review.ts`, `prompts.ts`, `context.ts`, `routes.ts` |
| `packages/server/src/adapters/mockAi.ts` | mock outputs for `daily_plan` v2, `lesson_material`, `cover_lesson`, `catch_up_plan` |
| `packages/server/src/designer/blocks/os/planning-policy.ts` + `os-blocks.ts planningPolicyBlock` | designer block `os.planning_policy` |
| `supabase/migrations/20261204200001_os_planning_specialty.sql` | new tables, RLS, AI prices, PII registry |
| `apps/web/app/os/lesson-plans/{pacing,reflect,cover,cover/[id],dashboard,bank,policy,[id]/print}` | new screens |
| `apps/web/components/lesson2/*` | plan panel (quality, materials, comments, bank), Bloom meter, material view, class profile editor |
| `packages/shared/src/i18n/source/09-lesson2.txt` | strings (en / hi / te; Hindi and Telugu need native review) |
| Tests | `packages/shared/test/lesson-specialty.test.ts` (24), `packages/server/test/lesson2.test.ts` (16), harness fixtures in `test-platform/fixture-os.ts`, browser `apps/web/e2e/lesson2.mjs` (33 checks) |

## 1. Pacing engine and coverage forecast

* **Calendar** (`teachingSlots`): the section-subject's periods per ISO weekday come from the published timetable
  (`core.timetable_entries` of the current version, read only; fallback `programme_subjects.periods_per_week`). Removed:
  holidays (`workCalendar`), exam windows (`core.calendar_events` layer `exam` and `core.exams` for the programme), the
  policy's revision days before each exam, periods taken by events of the policy's layers (default `event`, `activity`;
  `event_periods_lost` per day) and short days (an event titled "half day" / "short day" halves the day).
* **Guide** (`buildPacingGuide`): chapters of the annual plan (in its order and periods) or else the curriculum map
  (est. periods, weights). Short calendar → periods shared by weight (largest remainder, ≥ 1 each), `compressed` lists
  what was cut; spare periods stay at the end. Each chapter gets start / end dates and the exam it must precede.
* **Forecast** (`forecastCoverage`): planned-to-date vs taught (class logs, so every log, delivered plan, reflection and
  cover counts automatically), **teaching days behind** (distinct teaching dates of the missing periods), pace (taught /
  planned over the last 4 weeks, clamped 0.3–1.5) and the projected end of every remaining chapter at that pace; the first
  chapter that ends on or after its exam is `firstSlip` ("Maths 9A is 9 teaching days behind; at the current pace
  'Circles' finishes after Half-yearly exams"). Status: at risk / critical from the policy (default 3 / 8 days).
* **Slip alerts**: when a guide's status worsens, the teacher, the subject's HOD (department head) and the policy's
  `alert_roles` get `coverage.at_risk` (urgent when critical), once per status per month.
* **Catch-up** (`catchUpOptions`, free; one click): merge short adjacent chapters, drop optional chapters (self-study),
  move practice to homework, compress by weight, extra periods per week; each with periods saved, closes-the-gap,
  risk and trade-off text; the lowest-risk option that closes the gap is recommended. "Write this up for me" is the AI
  action `catch_up_plan` (1 credit, fair use 10 / day).
* **Nightly job** `pacing_refresh` per branch (scheduler, orgs with the OS only via `os.active_orgs()`, lesson planner on):
  refreshes every guide and builds guides for allocations whose class has an annual plan. A guide is also built on first
  view and refreshed after each reflection.

Routes: `GET /planning/pacing?section_id&subject_id`, `POST /planning/pacing/build`, `GET /planning/pacing/overview`,
`POST /planning/pacing/refresh`, `POST /planning/pacing/catch-up`.

## 2. Teach → reflect → adapt

`/os/lesson-plans/reflect` (phone first, linked from My Day): today's periods and covers; three taps for timing, a tap per
exit-ticket question (0/25/50/75/100 % correct) or "how much understood", optional reteach chips and one line on what
worked. Class level only: the notes go through the designer's privacy filter (roster names → tokens, phones and e-mails
removed) before they are stored. Saving writes `os.lesson_reflections`, a class log for the period if none exists
(coverage), moves an approved / delivered plan to `reflected`, and refreshes the pacing forecast.
`POST /planning/generate` (the new plan page uses it by default) reads the last three reflections of the section-subject
(`reflectionSignal`): weak questions (< policy `reflection_low_pct`, default 60 %), reteach notes, timing drift → the prompt
gets a "Reflection signal" section and the plan opens with a reteach (or retrieval) warm-up (`applyWarmUp` repairs it
deterministically and keeps the minutes exact). History per unit: `GET /planning/reflections`.

## 3. Materials from one plan

`POST /lesson-plans/:id/materials {kind}`: worksheet (tiered support / core / extension), quiz, exit ticket, rubric,
homework, vocabulary, board-work layout, discussion questions. Every item names the objective it checks and its Bloom
level; `validateMaterial` rejects unknown objectives, untiered worksheets, MCQ answers not among the options, missing
answers (regenerate). Saved in `os.plan_materials` (one row per kind, versioned), with the alignment and Bloom result.
Quiz / worksheet / exit-ticket / homework questions are added to `core.question_bank` as **drafts** (`source ai`, topic,
type, marks, difficulty from Bloom) when the teacher holds `question_papers.create`. AI action `lesson_material`
(0.5 credit, fair use 40 per person per day; `checkCredits` now applies a daily fair-use limit to paid actions that have
one). Print: `/os/lesson-plans/:id/print?kind=…|all` — clean A4 HTML (school name, class, name / roll lines, student copy,
answer key on its own page), no PDF dependency.
Every plan shows (plan page, "Quality and alignment"): the Bloom meter (plan and materials) against the policy's
`bloom_higher_min`, the objective-to-assessment check (plan, plus materials), the automatic rubric score, curriculum tags
(map outcomes used; CBSE competencies / NEP elements; Cambridge objective codes, command words, AOs), the warm-up, groups and
bilingual notes. `validatePlan` gains an opt-in `quality` option (`bloom_imbalance`, `objective_unassessed`), used by the v2
generator to regenerate weak plans.

## 4. Differentiation by class profile

`os.class_profiles` per section (optionally per subject): size, below / at / above counts, EAL and SEN counts, medium,
language of bilingual notes, resources — numbers only. `groupingSuggestion` turns the counts into support / core / extension
groups; the prompt gets `profileForPrompt` (counts only) and the repair step forces group sizes from the counts. With a notes
language the plan carries 2–4 Hindi / Telugu teacher notes. Editor on the new plan page; `GET/POST /planning/class-profile`.

## 5. Substitute-ready

Integration only through the substitution records: the substitution service (unchanged) sets `cover_plan_id` to the period's
own plan or calls `planning.coverPlan`, which now first builds a structured **cover lesson** from the unit the class is in
(recent class-log topics or the pacing guide's current chapter; AI action `cover_lesson`, 0.5 credit; steps add up to the
period length; 5 questions with answers; the old companion shape is kept in `content.cover`). The covering teacher opens
`/os/lesson-plans/cover/:substitutionId` (My Day links the substitution there; list at `/os/lesson-plans/cover`): period,
absent teacher, recent topics, the plan (read only, through the substitution — `getPlan` and the materials list allow the
assigned substitute), its materials, and one tap **Lesson delivered** / **Could not** with an optional note. That writes
`os.cover_handoffs`, logs the class (coverage) and notifies the original teacher. Routes: `GET /planning/cover/mine`,
`GET /planning/cover/:id`, `POST /planning/cover/:id/delivered`.

## 6. Review, bank and dashboard

* Inline comments per plan section with replies and resolve (`os.plan_comments`; reviewers, coordinators, the owner).
* Plan-quality rubric (alignment, timing, differentiation, assessment, 0–4 each, weights from the policy): automatic score
  stored per plan; reviewers save their own (`POST /lesson-plans/:id/quality`).
* Review SLA: daily job `plan_review_sla` reminds the current step's reviewers after `review_sla_hours` (default 24) and
  escalates to coordinators / principal at twice that.
* Plan bank: rating + "what worked" per person (`os.bank_feedback`, one per person, keeps `rating_sum/count` in step),
  share with every branch of the group (existing `share_with_group` + RLS), search by branch or group with rating,
  quality and materials (`/os/lesson-plans/bank`), **copy forward** to the latest curriculum map with a curriculum diff
  (chapters added / removed, periods, topics, outcomes) and topic mapping by name.
* Coordinator dashboard `/os/lesson-plans/dashboard` (`GET /planning/dashboard`, lesson planner view or approve at
  department scope or wider): plans due / on time / late / missing and quality by teacher, review queue vs SLA, coverage by
  subject / teacher / class from the forecasts, reflection signals (weak exit tickets, ran over, reteach notes), covers
  delivered. Usable at phone width (checked in the browser test).

## Policy and the AI designer

`os.planning_policies` (one row per school): `at_risk_days`, `critical_days`, `exam_buffer_days`, `event_periods_lost`,
`event_layers`, `review_sla_hours`, `bloom_higher_min`, `reflection_low_pct`, `reflection_prompts`, `quality_weights`,
`alert_roles`. Settings screen `/os/lesson-plans/policy` (lesson planner configure) and the designer block
`os.planning_policy` ("Alert the principal when a class is 5 teaching days behind, keep 3 revision days before exams,
coordinators review plans within 12 hours, reflection prompts "Did the hook work?"" → validated preview → publish → undo).
The mock planner recognises such requests.

## Data and security

New tables (all `org_id`, `os.std`, RLS by `os.apply_rls`, platform audit trigger): `planning_policies` (config),
`class_profiles` (member), `pacing_guides` and `lesson_reflections` (entity, owner `staff_id`), `plan_materials`,
`plan_comments`, `plan_quality_scores` (child of the planner), `cover_handoffs` (entity of substitution, owner the
substitute), `bank_feedback` (member). Cross-person reads and writes (a substitute reading the absent teacher's plan, the
dashboard, notifications) run as the org's OS system actor after an explicit check in the service. Person columns are in
`core.pii_registry` (work records retained pseudonymously; free-text notes anonymised). No student or staff data is sent
to the AI: plans use class profiles (counts), notes pass the privacy filter, and the server test asserts that no roster
name, staff name, phone or e-mail reaches the provider. Gemini free tier: the strong model is `gemini-flash-latest`
(platform setting, decision 60).

AI prices (`billing.ai_action_costs`, AutoEd defaults): `daily_plan` 1 (unchanged; v2 plans use it), `lesson_material` 0.5
(fair use 40/day), `cover_lesson` 0.5, `catch_up_plan` 1 (fair use 10/day).

## Running the checks

```
DATABASE_URL=postgres://postgres@localhost:54322/<db> AUTH_PROVIDER=dev AUTH_JWT_SECRET=x
pnpm i18n:build && pnpm db:reset && pnpm lint && pnpm typecheck
pnpm --filter @autoed/shared test && pnpm --filter @autoed/server test && POSTGREST_PORT=4711 pnpm test:platform
pnpm --filter @autoed/web build
# browser (mock AI needs next dev):  cd apps/web && AUTH_PROVIDER=dev NEXT_PUBLIC_AUTH_PROVIDER=dev AUTH_JWT_SECRET=x npx next dev -p 4722
BASE_URL=http://localhost:4722 CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome NODE_PATH=/opt/node-tools/node_modules node apps/web/e2e/lesson2.mjs
```
The browser test needs a school day (the teacher has periods today) and writes screenshots to `/tmp/claude-0`.

## Known gaps

* Short days are recognised by the event title ("half day", "short day"); a proper calendar field would be better.
* Chapters are mapped on copy-forward by name; renamed chapters show as removed + added in the diff.
* The cover lesson is generated when the substitute is assigned (or when the cover view is first opened if that failed);
  a cover assigned while the wallet is empty falls back to the older companion cover plan or none.
* The class profile is kept per section by hand; it is not derived from ERP assessment data yet.
* Hindi and Telugu strings are a first translation and need native review.
