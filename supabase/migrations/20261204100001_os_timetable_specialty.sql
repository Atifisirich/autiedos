-- Timetable specialty (docs/timetable-specialty.md): quality settings per school / branch, the three generated options of a
-- run, saved what-if scenarios, elective blocks / ability sets, and substitution offers (accept / decline / escalate).
-- Additive only. Every table: org_id, os.std, os.apply_rls (platform baseline + OS policies), audit trigger.

-- combined classes and blocks: the generator's combined key is kept so a teacher in several sections at once is not a clash
alter table core.timetable_entries add column if not exists combined_key text;

-- ---------------------------------------------------------------- settings (designer block os.timetable_rules)
create table os.timetable_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid references core.branches(id) on delete cascade,   -- null = whole school
  preset text not null default 'cbse' check (preset in ('cbse','cambridge','custom')),
  weights jsonb not null default '{}'::jsonb,                      -- quality weights 0..10 (overrides of the preset)
  rules jsonb not null default '{}'::jsonb,                        -- core_before, lunch_after, pe_subjects, heavy_subjects, pe_never_after_lunch, max_consecutive, travel_periods, lab_room_types, day_patterns
  substitution jsonb not null default '{}'::jsonb,                 -- ranking weights, offer_minutes, auto_escalate
  unique nulls not distinct (org_id, branch_id)
);
select os.std('timetable_settings');
select os.apply_rls('timetable_settings', 'config', 'timetable');

-- ---------------------------------------------------------------- elective blocks and ability sets
create table os.timetable_blocks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid not null references core.branches(id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9][a-z0-9_]*$'),
  name text not null,
  kind text not null default 'elective' check (kind in ('elective','set')),
  section_ids uuid[] not null,
  periods_per_week integer not null check (periods_per_week between 1 and 20),
  double_periods integer not null default 0,
  lessons jsonb not null default '[]'::jsonb,                      -- [{subject_id, teacher (staff id), room_type, students}]
  active boolean not null default true,
  unique (org_id, branch_id, key)
);
select os.std('timetable_blocks');
select os.apply_rls('timetable_blocks', 'config', 'timetable');

-- ---------------------------------------------------------------- the options of one generation run
create table os.timetable_options (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid not null references core.branches(id) on delete cascade,
  version_id uuid not null unique references core.timetable_versions(id) on delete cascade,
  option_group uuid not null,
  profile text not null check (profile in ('balanced','teacher_friendly','student_friendly')),
  seed integer not null default 1,
  weights jsonb not null default '{}'::jsonb,
  quality jsonb,                      -- QualityReport with the school's weights
  profile_quality jsonb,              -- with the option's own weights
  tradeoffs jsonb not null default '[]'::jsonb,
  stats jsonb not null default '{}'::jsonb,
  chosen boolean not null default false
);
select os.std('timetable_options');
create index timetable_options_group on os.timetable_options(org_id, option_group);
select os.apply_rls('timetable_options', 'config', 'timetable');

-- ---------------------------------------------------------------- what-if scenarios (simulations; live data is never changed)
create table os.timetable_scenarios (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid not null references core.branches(id) on delete cascade,
  version_id uuid references core.timetable_versions(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('teacher_leave','add_section','bell_change','room_unavailable')),
  params jsonb not null default '{}'::jsonb,
  result jsonb                        -- impact + options summary (counts, quality), not the full entries
);
select os.std('timetable_scenarios');
select os.apply_rls('timetable_scenarios', 'config', 'timetable');

-- ---------------------------------------------------------------- substitution offers
create table os.substitution_offers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references core.organizations(id) on delete cascade,
  branch_id uuid not null references core.branches(id) on delete cascade,
  substitution_id uuid not null references os.substitutions(id) on delete cascade,
  staff_id uuid not null references core.staff(id) on delete cascade,
  rank integer,
  score numeric,
  status text not null default 'offered' check (status in ('offered','accepted','declined','expired','withdrawn')),
  offered_at timestamptz not null default now(),
  expires_at timestamptz,
  responded_at timestamptz,
  reason text,
  escalated boolean not null default false
);
select os.std('substitution_offers');
create index substitution_offers_sub on os.substitution_offers(org_id, substitution_id);
create index substitution_offers_staff on os.substitution_offers(org_id, staff_id, status);
create unique index substitution_offers_open on os.substitution_offers(substitution_id) where status = 'offered' and deleted_at is null;
select os.apply_rls('substitution_offers', 'entity', 'substitution', 'staff_id');

-- ---------------------------------------------------------------- compliance registry (staff work records, like os.substitutions)
insert into core.pii_registry (schema_name, table_name, person_type, key_column, contact_columns, is_subject, link_columns,
                               pii_columns, audit_columns, anonymise_values, erasure_mode, retain_reason, erase_order, note)
values
  ('os', 'substitution_offers', 'staff', 'staff_id', '{}', false, '{}', array['staff_id'], '{}', '{}', 'retain',
   'Work record made in the course of employment (planning, teaching, duties, timetable); the staff row is pseudonymous (retention schedule 2.1 operational records, CONFIRM).',
   100, 'Substitution offers made to and answered by the staff member.');

-- ---------------------------------------------------------------- the academic coordinator runs the timetable desk
-- (generate options, what-if, blocks, settings); publishing stays with principal / vice principal (timetable.approve).
-- Same change as the role preset (packages/shared/src/presets/roles.ts) for schools created before this migration.
insert into os.role_permissions (org_id, role_id, module, action, scope)
select r.org_id, r.id, 'timetable', a.action, 'branch'
from os.roles r cross join (values ('create'), ('configure')) a(action)
where r.key = 'academic_coordinator' and r.deleted_at is null
on conflict (role_id, module, action) do nothing;
