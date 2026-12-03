-- AutoEd OS: lesson planning specialty (docs/lesson-planning-specialty.md). Additive.
--
-- New os tables (org_id, os.std standard columns, RLS through os.apply_rls, platform audit trigger):
--   planning_policies     the school's pacing / review / quality / reflection policy (designer block os.planning_policy)
--   class_profiles        class profile per section (and subject): counts only, never names
--   pacing_guides         pacing guide + nightly coverage forecast per section and subject
--   lesson_reflections    20-second class-level reflection after a lesson (teach -> reflect -> adapt)
--   plan_materials        generated materials of a plan (worksheet, quiz, exit ticket, rubric ...), printable
--   plan_comments         coordinator inline comments per plan section (threads, resolve)
--   plan_quality_scores   plan-quality rubric (auto and reviewer)
--   cover_handoffs        substitute-ready hand-off of one substitution (plan + materials, "lesson delivered" note)
--   bank_feedback         plan-bank ratings and "what worked" reflections
-- Plus the AI prices of the new actions (billing.ai_action_costs) and the compliance registry rows.

-- ---------------------------------------------------------------- tables
create table os.planning_policies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid references core.branches(id) on delete cascade,
  key text not null default 'school' check (key ~ '^[a-z][a-z0-9_]*$'),
  name text not null default 'Planning policy',
  settings jsonb not null default '{}'::jsonb,
  unique (org_id, key)
);
select os.std('planning_policies');

create table os.class_profiles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid references core.branches(id) on delete cascade,
  section_id uuid not null references core.sections(id) on delete cascade,
  subject_id uuid references core.subjects(id) on delete cascade,
  -- numbers and language only (classProfileSchema): size, below / at / above, eal, sen, medium, notes_language, resources
  profile jsonb not null,
  unique nulls not distinct (section_id, subject_id)
);
select os.std('class_profiles');

create table os.pacing_guides (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid not null references core.branches(id) on delete cascade,
  academic_year_id uuid not null references core.academic_years(id) on delete cascade,
  section_id uuid not null references core.sections(id) on delete cascade,
  subject_id uuid not null references core.subjects(id) on delete cascade,
  programme_id uuid references core.programmes(id) on delete set null,
  curriculum_subject_id uuid references os.curriculum_subjects(id) on delete set null,
  staff_id uuid references core.staff(id) on delete set null,
  items jsonb not null default '[]'::jsonb,
  calendar jsonb not null default '{}'::jsonb,
  forecast jsonb,
  status text check (status is null or status in ('on_track','at_risk','critical')),
  days_behind integer,
  periods_behind integer,
  refreshed_at timestamptz,
  alerted_status text,
  unique (academic_year_id, section_id, subject_id)
);
select os.std('pacing_guides');

create table os.lesson_reflections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid not null references core.branches(id) on delete cascade,
  plan_id uuid references os.lesson_plans(id) on delete set null,
  section_id uuid not null references core.sections(id) on delete cascade,
  subject_id uuid not null references core.subjects(id) on delete cascade,
  topic_id uuid references os.curriculum_topics(id) on delete set null,
  staff_id uuid not null references core.staff(id) on delete cascade,
  date date not null,
  period_seq integer,
  pace text not null check (pace in ('as_planned','ran_over','ran_short')),
  minutes_delta integer not null default 0,
  reteach text[] not null default '{}',
  exit_results jsonb not null default '[]'::jsonb,
  understood_pct integer check (understood_pct is null or understood_pct between 0 and 100),
  what_worked text,
  client_id text
);
select os.std('lesson_reflections');
create unique index lesson_reflections_once on os.lesson_reflections(section_id, subject_id, date, coalesce(period_seq, 0)) where deleted_at is null;
create index lesson_reflections_recent on os.lesson_reflections(org_id, section_id, subject_id, date desc);

create table os.plan_materials (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid references core.branches(id) on delete cascade,
  plan_id uuid not null references os.lesson_plans(id) on delete cascade,
  kind text not null check (kind in ('worksheet','quiz','exit_ticket','rubric','homework','vocabulary','board_layout','discussion','cover_lesson')),
  content jsonb not null,
  version integer not null default 1,
  alignment jsonb not null default '{}'::jsonb,
  bloom jsonb not null default '{}'::jsonb,
  bank_question_ids uuid[] not null default '{}',
  ai_generation_id uuid,
  unique (plan_id, kind)
);
select os.std('plan_materials');

create table os.plan_comments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid references core.branches(id) on delete cascade,
  plan_id uuid not null references os.lesson_plans(id) on delete cascade,
  section_key text not null,
  author_id uuid references core.staff(id) on delete set null,
  parent_id uuid references os.plan_comments(id) on delete cascade,
  body text not null,
  resolved_at timestamptz,
  resolved_by uuid references core.staff(id) on delete set null
);
select os.std('plan_comments');
create index plan_comments_plan on os.plan_comments(plan_id);

create table os.plan_quality_scores (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid references core.branches(id) on delete cascade,
  plan_id uuid not null references os.lesson_plans(id) on delete cascade,
  source text not null check (source in ('auto','reviewer')),
  reviewer_id uuid references core.staff(id) on delete set null,
  alignment smallint not null check (alignment between 0 and 4),
  timing smallint not null check (timing between 0 and 4),
  differentiation smallint not null check (differentiation between 0 and 4),
  assessment smallint not null check (assessment between 0 and 4),
  total integer not null check (total between 0 and 100),
  notes jsonb not null default '[]'::jsonb,
  note text
);
select os.std('plan_quality_scores');
create unique index plan_quality_auto on os.plan_quality_scores(plan_id) where source = 'auto' and deleted_at is null;

create table os.cover_handoffs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid not null references core.branches(id) on delete cascade,
  substitution_id uuid not null references os.substitutions(id) on delete cascade,
  plan_id uuid references os.lesson_plans(id) on delete set null,
  absent_staff_id uuid references core.staff(id) on delete set null,
  substitute_staff_id uuid references core.staff(id) on delete set null,
  opened_at timestamptz,
  delivered boolean,
  note text,
  covered_until text,
  delivered_at timestamptz,
  unique (substitution_id)
);
select os.std('cover_handoffs');

create table os.bank_feedback (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid references core.branches(id) on delete cascade,
  plan_id uuid not null references os.lesson_plans(id) on delete cascade,
  staff_id uuid not null references core.staff(id) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  what_worked text,
  unique (plan_id, staff_id)
);
select os.std('bank_feedback');

-- ---------------------------------------------------------------- row level security (20261116000005 generator)
select os.apply_rls('planning_policies', 'config', 'lesson_planner');
select os.apply_rls('class_profiles', 'member', 'lesson_planner');
select os.apply_rls('pacing_guides', 'entity', 'lesson_planner', 'staff_id');
select os.apply_rls('lesson_reflections', 'entity', 'lesson_planner', 'staff_id');
select os.apply_rls(t, 'child', 'lesson_planner') from unnest(array['plan_materials','plan_comments','plan_quality_scores']) t;
select os.apply_rls('cover_handoffs', 'entity', 'substitution', 'substitute_staff_id');
select os.apply_rls('bank_feedback', 'member', 'lesson_planner');

grant select, insert, update, delete on os.planning_policies, os.class_profiles, os.pacing_guides, os.lesson_reflections, os.plan_materials,
  os.plan_comments, os.plan_quality_scores, os.cover_handoffs, os.bank_feedback to authenticated, os_server;
grant all on os.planning_policies, os.class_profiles, os.pacing_guides, os.lesson_reflections, os.plan_materials,
  os.plan_comments, os.plan_quality_scores, os.cover_handoffs, os.bank_feedback to service_role;
revoke all on os.planning_policies, os.class_profiles, os.pacing_guides, os.lesson_reflections, os.plan_materials,
  os.plan_comments, os.plan_quality_scores, os.cover_handoffs, os.bank_feedback from anon;

-- ---------------------------------------------------------------- AI prices (AutoEd defaults; fair use per person per day)
insert into billing.ai_action_costs (org_id, action, credits, included, daily_fair_use, model_tier) values
  (null, 'lesson_material', 0.5, false, 40, 'strong'),
  (null, 'cover_lesson', 0.5, false, null, 'fast'),
  (null, 'catch_up_plan', 1, false, 10, 'strong')
on conflict (org_id, action) do nothing;

-- ---------------------------------------------------------------- compliance registry (catalogue test)
-- Work records made in the course of employment: the staff row is pseudonymous on erasure (retention schedule 2.1).
-- Free-text notes of a reflection, a comment or a bank rating are anonymised.
insert into core.pii_registry (schema_name, table_name, person_type, key_column, contact_columns, is_subject, link_columns,
                               pii_columns, audit_columns, anonymise_values, erasure_mode, retain_reason, erase_order, note)
values
  ('os', 'pacing_guides', 'staff', 'staff_id', '{}', false, '{}', array['staff_id'], '{}', '{}'::jsonb, 'retain',
   'Work record made in the course of employment (planning, teaching, duties, timetable); the staff row is pseudonymous (retention schedule 2.1 operational records, CONFIRM).', 100, 'Pacing guides and coverage forecasts of the teacher.'),
  ('os', 'lesson_reflections', 'staff', 'staff_id', '{}', false, '{}', array['what_worked'], '{}', '{}'::jsonb, 'anonymise',
   null, 100, 'Class-level lesson reflections of the teacher: the notes are removed, the numbers stay for coverage.'),
  ('os', 'cover_handoffs', 'staff', 'substitute_staff_id', '{}', false, '{}', array['note'], '{}', '{}'::jsonb, 'anonymise',
   null, 100, 'Cover lessons the staff member delivered as a substitute: the note is removed.'),
  ('os', 'cover_handoffs', 'staff', 'absent_staff_id', '{}', false, '{}', array['absent_staff_id'], '{}', '{}'::jsonb, 'retain',
   'Work record made in the course of employment (planning, teaching, duties, timetable); the staff row is pseudonymous (retention schedule 2.1 operational records, CONFIRM).', 100, 'Cover lessons for the staff member while absent.'),
  ('os', 'bank_feedback', 'staff', 'staff_id', '{}', false, '{}', array['what_worked'], '{}', '{}'::jsonb, 'anonymise',
   null, 100, 'Plan-bank ratings by the staff member: the "what worked" note is removed, the rating stays.'),
  ('os', 'plan_comments', 'staff', 'author_id', '{}', false, '{}', array['body'], '{}', '{"body":"[erased]"}'::jsonb, 'anonymise',
   null, 100, 'Review comments written by the staff member.'),
  ('os', 'plan_quality_scores', 'staff', 'reviewer_id', '{}', false, '{}', array['note'], '{}', '{}'::jsonb, 'anonymise',
   null, 100, 'Plan-quality scores given by the staff member as reviewer.');
