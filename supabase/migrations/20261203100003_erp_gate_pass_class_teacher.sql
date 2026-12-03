-- An early pickup asked for in the parent app (erp.request_gate_pass) never reached the class teacher: the request carries no
-- data.steps, and erp.can_decide_approval only let a step's role decide, so only the group admin saw it (QA pass, docs/qa-erp.md).
-- Additive: the same function, with the class teacher as the one step of a gate pass that has no step list.
create or replace function erp.can_decide_approval(a core.approval_requests) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := erp.my_erp_role();
  -- erp.request_gate_pass (the parent app's early pickup) stores no step list: its one step is the class teacher (QA pass).
  v_step text := coalesce(a.data->'steps'->>(a.current_seq - 1), case when a.linked_type = 'gate_pass' and a.current_seq = 1 then 'class_teacher' end);
begin
  if a.status <> 'pending' or a.org_id is distinct from app.current_org_id() or not app.user_has_product(a.org_id, 'erp')
     or app.my_member_kind() is distinct from 'staff' or v_role is null then return false; end if;
  if a.branch_id is not null and not (a.branch_id = any(app.user_branch_ids())) then return false; end if;
  if v_role = 'group_admin' then return true; end if;
  if a.applicant_user_id is not distinct from app.uid() then return false; end if;
  if v_step is null or v_step <> v_role then return false; end if;
  if v_step = 'class_teacher' and a.student_id is not null then
    return exists (select 1 from core.students s join core.sections sec on sec.id = s.section_id and sec.org_id = s.org_id
                    where s.id = a.student_id and s.org_id = a.org_id and sec.class_teacher_id = app.my_core_staff_id());
  end if;
  return true;
end $$;
