# Timetable specialty

The timetable and substitution modules moved from "generate and edit" to a scored, explainable, what-if-capable
timetable desk (owner request, 2026-12-03: "timetable and lesson planning are just basics ... improve them to specialty
level"). Builds on PRD 5.3 / 5.4. Everything is additive: the existing generator API (`generateTimetable`), routes,
screens and the PRD 5.4 ranker (`rankSubstitutes`) keep working unchanged.

## Where things are

| Path | What |
|---|---|
| `packages/shared/src/timetable/generator.ts` | greedy + backtracking generator, now with blocks / ability sets, room capacity, several rooms per block, barred subject slots, rooms out of use, shared-teacher travel buffers, double → two singles fallback, and the seeded optimiser (`optimize`) |
| `packages/shared/src/timetable/quality.ts` | quality engine: 11 weighted soft preferences, CBSE and Cambridge presets, `scoreTimetable`, `qualityDelta`, local cost weights for the optimiser |
| `packages/shared/src/timetable/alternatives.ts` | three profiles (balanced / teacher-friendly / student-friendly), `generateOptions`, `compareOptions` (trade-offs) |
| `packages/shared/src/timetable/structures.ts` | `applyRules` (hard school rules), `withLabDoubles`, `withDayPattern` (exam week / short days), weekly capacity / demand |
| `packages/shared/src/timetable/whatif.ts` | `simulateScenario`: teacher leave, add a section, bell change, room unavailable → impact + ranked repair options |
| `packages/shared/src/timetable/diff.ts` | `diffTimetables`: moved / other teacher / other room / added / removed, per section and teacher |
| `packages/shared/src/timetable/analytics.ts` | `workloadAnalytics`: heat map, Jain fairness index, free-period clusters, room utilisation |
| `packages/shared/src/timetable/settings.ts` | zod schemas: settings (screen, API and designer block), what-if, offers, blocks |
| `packages/shared/src/rules/rankSubstitutes.ts` | + `rankSubstitutesWeighted`, `fairnessLedger`, `nextOfferCandidate` |
| `supabase/migrations/20261204100001_os_timetable_specialty.sql` | `os.timetable_settings`, `os.timetable_blocks`, `os.timetable_options`, `os.timetable_scenarios`, `os.substitution_offers`, `core.timetable_entries.combined_key`, PII registry row, coordinator permissions |
| `packages/server/src/services/timetable-specialty.ts` | settings, options job, choose, quality, drag preview, diff, what-if, scenarios, blocks, analytics, CSV, ICS, offers, ledger |
| `packages/server/src/api/timetable-specialty.ts` | the routes (registered by one call in `api/index.ts`) |
| `packages/server/src/designer/blocks/os/timetable.ts` | designer block `os.timetable_rules` |
| `apps/web/app/os/timetable/page.tsx`, `print/page.tsx`, `apps/web/components/timetable/*` | screens |
| `apps/web/app/os/substitution/page.tsx` | board with offers, teacher offer cards, fairness ledger |
| `packages/shared/src/i18n/source/09-timetable-specialty*.txt` | strings (en / hi / te; Hindi and Telugu need native review) |
| Tests | `packages/shared/test/timetable-specialty.test.ts`, `packages/server/test/timetable-specialty.test.ts`, harness fixtures in `packages/server/test-platform/fixture-os.ts`, browser `apps/web/e2e/timetable.mjs` |

## Quality engine

Hard rules stay with the generator and `detectClashes` (no clash, teacher limits, fixed slots, unavailable slots).
Soft preferences are scored by `scoreTimetable(input, entries, weights, rules)`. Each component is a count that is shown
in words (`ttq.<key>.explain`: "6 of 240 core lessons are after the morning periods"), a 0-100 score and a weight 0-10;
the total is the weighted average of the components that apply (a school without shared teachers is not scored on travel).

| Key | Counts |
|---|---|
| `core_early` | core lessons after period `core_before` (weighted by how late) |
| `heavy_last` | school days ending with a heavy subject (`heavy_subjects`; default: maths / science subjects) |
| `lab_double` | lab / practical periods (`lab_room_types`) that are single periods |
| `spread` | lessons of a subject on a day that already has it (doubles count once) |
| `teacher_gaps` | idle periods between a teacher's first and last lesson |
| `pe_after_lunch` | PE / activity periods right after lunch (`lunch_after`; default read from the bell schedule's lunch break) |
| `consecutive` | teacher-days over `max_consecutive` periods in a row |
| `continuity` | lessons not taught by the class's usual teacher of the subject |
| `travel` | days a shared teacher works at two branches |
| `balanced_days` | teachers whose heaviest day is more than 3 periods above their lightest |
| `class_teacher_first` | class-days where the class teacher does not take period 1 |

Presets: **CBSE** (core early 8, PE away from lunch 7, class teacher first 7, spread 7 ...) and **Cambridge** (lab doubles
8, continuity 7, spread 7 ...). A school stores only overrides; the branch row overrides the school row. Default preset:
Cambridge when the branch name says Cambridge / IGCSE, else CBSE (a heuristic; set it explicitly in Rules).

## Optimiser and the three options

After the greedy pass, `generateTimetable({ ...input, optimize: { weights, rules, seed, iterations, timeBudgetMs } })`
runs simulated annealing: move a lesson to another legal slot or swap two lessons of a class, accept when the local cost
(the quality weights turned into per-class-day and per-teacher-day costs) falls, or with falling probability when it rises.
Hard rules are never broken (the same `blockers` and room checks). Pinned (locked) cells and fixed slots never move. The
budget is an iteration count (default 40 per lesson, 2,000-60,000), so the same input and seed always give the same
timetable; `timeBudgetMs` (default 20 s) is only a safety stop.

`generateOptions` runs three profiles: **balanced** (the school's weights), **teacher-friendly** (teacher keys ×2.5,
student keys ×0.5) and **student-friendly** (the reverse; also asks for lab doubles). Each option is scored with the
school's weights (comparable) and its own; `compareOptions` gives, per pair, where an option is better and worse
("Fewer idle periods between lessons: 320 vs 410 in Student-friendly"). The recommended option has the fewest unplaced
periods, then the best score.

Measured (shared test, this container): 40 sections / 60 teachers / 1,520 students, three optimised options in about 3 s
(budget in the test: 60 s); greedy alone 70 ms.

Server: `POST /timetable/options {name, keep_locked_from_version_id?}` creates three versions (status `generating`) and an
`os.timetable_options` row each, and queues one `timetable_options` job (background, PRD 3.1). `GET /timetable/options`
returns the cards (quality, trade-offs, unplaced). `POST /timetable/options/:versionId/choose` keeps that one as a draft and
archives the other two (they can still be opened). Publishing stays with the principal / vice principal
(`timetable.approve`; it was `configure` before, which the coordinator now has).

## Special structures

* **Elective blocks and ability sets** (`os.timetable_blocks`, Rules tab): several lessons at the same time across several
  sections (Maths sets for 9A-9C, a language option block). Expanded into allocations sharing a `unitKey`; one entry per
  section and lesson (`group_key = blk:<key>`, `combined_key = blk:<key>:<i>`), one room per lesson that names a room type.
* **Combined classes**: as before (`combined_key`), now with one room big enough for all the sections.
* **Rooms with capacity**: `core.rooms.capacity` vs `core.sections.strength` (or a lesson's `students`); best fit, smallest
  room first. New unplaced reason `no_room_capacity`.
* **Co-teachers**: as before (`co_teacher_id`).
* **Teachers shared across branches**: their published lessons at the other branch are blocked, plus `travel_periods`
  before and after; the `travel` quality component counts two-branch days.
* **Per-day period counts**: as before (bell schedules by days); **exam week / short days**: `day_patterns` in the rules,
  used by the bell-change what-if (`withDayPattern`).
* **PE never right after lunch**: a hard rule (`pe_never_after_lunch`), applied to every generation, options and what-if.
* `core.timetable_entries.combined_key` is now stored, so a teacher in a combined class or block is not reported as a clash
  when the saved timetable is checked or published.

## What-if

`POST /timetable/what-if {version_id?, kind, params, save?, name?, create_draft?}` simulates on the published (or given)
version and never changes it:

| kind | params | breaks | repair options |
|---|---|---|---|
| `teacher_leave` | staff_id, from, to | the teacher's lessons on those weekdays | substitute cover (best free teacher per period), move the lessons to the days they are in, library / supervision |
| `add_section` | clone_of, size | teachers over their weekly limit | keep the timetable and fit the new section, regenerate the week |
| `bell_change` | periods_per_day or pattern_key | lessons beyond the new day length | keep and re-place only those, regenerate |
| `room_unavailable` | room_id, day?, period_seq? | lessons in that room | another free room of the same type, move the lessons |

Options are sorted by periods not taught, then quality change, then number of lessons changed; each has its quality delta
per component and sample changes. `save` stores the summary in `os.timetable_scenarios`; `create_draft` turns one option
into a new draft version (for review and publishing through the normal flow).

## Editing, versions, exports

* Drag and drop: while a lesson hovers a cell the grid calls `GET /timetable/versions/:id/preview-move` (cached per cell)
  and shows clashes and the quality change; the cell turns green / amber / red. Pin / unpin a cell (the existing lock);
  "Keep pinned periods of" passes them to a regeneration.
* `GET /timetable/versions/:id/quality`, `GET /timetable/diff?a&b` (Compare versions tab), `GET /timetable/analytics`
  (Workload tab: heat map, fairness index, free-period clusters, room utilisation, each teacher's week).
* `GET /timetable/export.csv?by&id[&audience=parent]` (no PDF dependency), `/os/timetable/print?by&id` (print-friendly page,
  the browser prints it), `&audience=parent` (subjects and times only, with an "add to my calendar" link).
* ICS: `GET /timetable/ics-link?by=teacher|section|parent&id` returns a signed link `/api/os/timetable/ics/<token>.ics`
  (HMAC with `AUTH_JWT_SECRET`, read as the org's system actor, weekly RRULE events until the end of the academic year).
  The existing staff calendar feed (`/calendar/:token.ics`) now also carries the teacher's lessons.
* Phone width: the grid becomes a day-by-day list; teachers default to their own timetable and do not see the coordinator
  tabs (options, what-if, compare, rules).

## Substitution

* Ranking: `rankSubstitutesWeighted` (default; `ranking: 'priority'` keeps the PRD 5.4 order). Factors 0-1, weighted
  (default subject 5, free 3, fairness 5, familiarity 3, consecutive 3, travel 2): teaches the subject (and wing), free
  time left today, substitutions this term against the others (the ledger), knows the class (class teacher / teaches it /
  covered it this term), periods in a row if assigned (0 above `max_consecutive`), travel from a lesson at another branch
  (a lesson there in the same period excludes the teacher). The ranked list keeps the old fields and adds `score`,
  `factors`, `termSubs`; the board shows "why".
* Offers (`os.substitution_offers`): mode `offer` (Rules tab or designer) sends the top candidate an offer automatically;
  on the board any candidate can be sent an offer. The teacher gets an urgent notification (push / WhatsApp per the
  `substitution.assigned` rule) and a card with Accept / Decline on `/os/substitution`. Accept assigns (system task + cover
  plan, as before). Decline or no answer within `offer_minutes` (default 15; the `substitution_offers` job every 5 minutes,
  or "Check offers") goes to the next candidate not yet asked and still free; when nobody is left the period becomes
  `uncovered` and coordinators are told.
* Fairness ledger (`GET /substitution/ledger`, tab on the board): substitutions taken this term against a fair share
  proportional to free periods, balance, declines, Jain index.

## Settings and the AI designer

`os.timetable_settings` (school row + optional branch row): `preset`, `weights`, `rules` (core_before, lunch_after,
pe_subjects, heavy_subjects by name or code, pe_never_after_lunch, max_consecutive, travel_periods, lab_room_types,
day_patterns) and `substitution` (mode, ranking, weights, offer_minutes, auto_escalate). Screen: Timetable → Rules.
Designer block **`os.timetable_rules`** (instance key `school`) uses the same schema; a plan names only what it changes and
the server block merges it into the row; undo restores the exact row. The mock planner understands "make PE never after
lunch", "no more than 3 periods in a row", "offer substitutions to the best teacher first" and CBSE / Cambridge.

## Permissions and data protection

* Academic coordinator: + `timetable.create` and `timetable.configure` at branch scope (preset and a migration for existing
  schools) to run the timetable desk; publishing needs `timetable.approve`.
* New tables: org_id, `os.std`, `os.apply_rls` (config tables: read by members, write with `timetable.configure`; offers:
  entity on `staff_id`, module `substitution`). Teachers read their own offers; answering checks the offer is theirs and
  writes through the system actor. `os.substitution_offers.staff_id` is registered in `core.pii_registry` (work record,
  retained like `os.substitutions`). The isolation harness has fixture rows for every new table.

## Known gaps

* The time cap of the optimiser can make a run under heavy load stop before its iteration budget (then not reproducible
  by seed); in tests the iteration budget always ends first.
* Ability sets assume the listed sections share their periods per day; blocks are per branch.
* What-if "add a section" clones only plain allocations (not combined classes or blocks of the cloned section).
* Offers are one at a time per period (no broadcast to several teachers at once).
* Hindi and Telugu strings need a native review.
