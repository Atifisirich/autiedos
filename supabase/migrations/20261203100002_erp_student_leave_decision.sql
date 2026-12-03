-- Parents' leave requests for their child (core.student_leave_requests, written by the ERP portal) had no one to decide them: the
-- update policy needs ERP leave edit, which a class teacher does not hold, and no staff screen listed them (QA pass, docs/qa-erp.md).
-- Additive: the class teacher of the child's section, or anyone with ERP leave edit in the child's branch, approves or rejects here;
-- the family is told. Approved days are pre-marked "on leave" by the roll call screen.
create or replace function erp.decide_student_leave(p_request uuid, p_ok boolean, p_note text default null) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := app.current_org_id();
  v_staff uuid := app.my_core_staff_id();
  r core.student_leave_requests;
  s core.students;
  v_ct uuid;
begin
  if v_org is null or not app.user_has_product(v_org, 'erp') or app.my_member_kind() is distinct from 'staff' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into r from core.student_leave_requests x where x.id = p_request and x.org_id = v_org and x.deleted_at is null for update;
  if not found then raise exception 'No such request.' using errcode = '22023'; end if;
  if r.status <> 'pending' then raise exception 'This request was already decided.' using errcode = '22023'; end if;
  select * into s from core.students x where x.id = r.student_id and x.org_id = v_org;
  select c.class_teacher_id into v_ct from core.sections c where c.id = s.section_id and c.org_id = v_org;
  if not ((v_staff is not null and v_staff = v_ct) or app.can('erp', 'leave', 'edit', v_org, s.branch_id, null)) then
    raise exception 'Only the class teacher or the leave approver can decide this request.' using errcode = '42501';
  end if;
  update core.student_leave_requests set status = case when p_ok then 'approved' else 'rejected' end, decided_by = v_staff, decided_at = now()
   where id = r.id;
  if r.requested_by_user_id is not null then
    insert into core.notifications (org_id, user_id, product_key, event_key, title, body, link, dedupe_key)
    values (v_org, r.requested_by_user_id, 'erp', 'student_leave.decided',
            case when p_ok then 'Leave approved for ' else 'Leave not approved for ' end || s.first_name,
            to_char(r.start_date, 'DD Mon') || case when r.end_date <> r.start_date then ' to ' || to_char(r.end_date, 'DD Mon') else '' end
              || coalesce('. ' || nullif(trim(p_note), ''), ''),
            '/erp/parent/requests', 'student_leave:' || r.id)
    on conflict do nothing;
  end if;
  return case when p_ok then 'approved' else 'rejected' end;
end $$;

revoke all on function erp.decide_student_leave(uuid, boolean, text) from public, anon;
grant execute on function erp.decide_student_leave(uuid, boolean, text) to authenticated;
