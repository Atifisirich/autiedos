-- ERP staff self-service on the OS-owned core tables (QA pass, docs/qa-erp.md). Additive.
--
-- core.leave_requests and core.staff_attendance are written by the OS (MAP-TABLES: "Writer OS"); their insert/update policies ask for an
-- OS permission. In a school that runs the ERP without the OS, the ERP screens "Apply for leave" (/erp/me, /erp/hr/leave), the geo check-in
-- (/erp/me) and staff attendance marking (/erp/attendance/staff) therefore failed with a row-level security error (the check-in even said
-- "Checked in"). These functions do the same writes for the ERP, with the ERP permissions the screens already check, the same way
-- erp.decide_approval already applies leave decisions to core.leave_requests. Nothing is opened to direct table writes.

-- A leave request for yourself, or (with ERP leave create) for a member of staff of your school. Always 'pending'; the approval decides.
create or replace function erp.apply_staff_leave(p_staff uuid, p_leave_type uuid, p_from date, p_to date, p_half_day text default 'none',
  p_days numeric default null, p_reason text default null) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := app.current_org_id();
  v_branch uuid;
  v_id uuid;
begin
  if v_org is null or not app.user_has_product(v_org, 'erp') then raise exception 'not allowed' using errcode = '42501'; end if;
  select s.branch_id into v_branch from core.staff s where s.org_id = v_org and s.id = p_staff and s.deleted_at is null;
  if not found then raise exception 'No such member of staff.' using errcode = '22023'; end if;
  if p_staff is distinct from app.my_core_staff_id() and not app.can('erp', 'leave', 'create', v_org, v_branch, null) then
    raise exception 'You can apply for your own leave only.' using errcode = '42501';
  end if;
  if p_leave_type is not null and not exists (select 1 from core.leave_types t where t.org_id = v_org and t.id = p_leave_type) then
    raise exception 'No such leave type.' using errcode = '22023';
  end if;
  if p_to < p_from then raise exception 'The end date is before the start date.' using errcode = '22023'; end if;
  insert into core.leave_requests (org_id, branch_id, staff_id, leave_type_id, start_date, end_date, half_day, days, reason, status)
  values (v_org, v_branch, p_staff, p_leave_type, p_from, p_to, coalesce(p_half_day, 'none'), p_days, p_reason, 'pending')
  returning id into v_id;
  return v_id;
end $$;

-- Mobile check-in for the caller: the first call of the day checks in (with the location), the next ones record the check-out.
create or replace function erp.staff_check_in(p_lat numeric default null, p_lng numeric default null) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := app.current_org_id();
  v_staff uuid := app.my_core_staff_id();
  v_branch uuid;
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_id uuid;
begin
  if v_org is null or not app.user_has_product(v_org, 'erp') or v_staff is null then raise exception 'not allowed' using errcode = '42501'; end if;
  select a.id into v_id from core.staff_attendance a where a.org_id = v_org and a.staff_id = v_staff and a.date = v_day and a.deleted_at is null;
  if v_id is not null then
    update core.staff_attendance set check_out_at = now() where id = v_id;
    return 'out';
  end if;
  select s.branch_id into v_branch from core.staff s where s.org_id = v_org and s.id = v_staff;
  insert into core.staff_attendance (org_id, branch_id, staff_id, date, status, source, check_in_at, check_in_lat, check_in_lng)
  values (v_org, v_branch, v_staff, v_day, 'present', 'app', now(), p_lat, p_lng);
  return 'in';
end $$;

-- Staff attendance register (rows: [{staff_id, status}]) for one date, with the ERP attendance permission of each person's branch.
create or replace function erp.mark_staff_attendance(p_date date, p_rows jsonb) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := app.current_org_id();
  r jsonb;
  v_branch uuid;
  n integer := 0;
begin
  if v_org is null or not app.user_has_product(v_org, 'erp') then raise exception 'not allowed' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'rows must be an array' using errcode = '22023'; end if;
  for r in select x from jsonb_array_elements(p_rows) x loop
    select s.branch_id into v_branch from core.staff s where s.org_id = v_org and s.id = (r->>'staff_id')::uuid and s.deleted_at is null;
    if not found then raise exception 'No such member of staff.' using errcode = '22023'; end if;
    if not app.can('erp', 'staff_attendance', 'create', v_org, v_branch, null) then
      raise exception 'You do not have permission to mark staff attendance.' using errcode = '42501';
    end if;
    insert into core.staff_attendance (org_id, branch_id, staff_id, date, status, source)
    values (v_org, v_branch, (r->>'staff_id')::uuid, p_date, r->>'status', 'manual')
    on conflict (org_id, staff_id, date) do update set status = excluded.status, source = 'manual', deleted_at = null;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function erp.apply_staff_leave(uuid, uuid, date, date, text, numeric, text) from public, anon;
revoke all on function erp.staff_check_in(numeric, numeric) from public, anon;
revoke all on function erp.mark_staff_attendance(date, jsonb) from public, anon;
grant execute on function erp.apply_staff_leave(uuid, uuid, date, date, text, numeric, text) to authenticated;
grant execute on function erp.staff_check_in(numeric, numeric) to authenticated;
grant execute on function erp.mark_staff_attendance(date, jsonb) to authenticated;
