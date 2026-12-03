-- Security review fixes (docs/security-review.md). Additive: no existing migration is edited.

-- SEC-11: erp.assessment_status(p_org, p_id) is exposed through the Data API (schema erp) and answered for any org, so a
-- signed-in parent of org A could read the status of an org B assessment by id. It now answers only for the caller's org.
-- Calls without user claims (the marks guard trigger under a server role, migrations) and platform admins keep working,
-- so the "marks are locked after publication" guard is unchanged. Applied only where the ERP migrations are (the
-- platform-only harness subset does not have the function); grants are restated so nothing reaches PUBLIC.
do $mig$
begin
  if to_regprocedure('erp.assessment_status(uuid, uuid)') is null then return; end if;
  execute $fn$
    create or replace function erp.assessment_status(p_org uuid, p_id uuid) returns text
    language plpgsql stable security definer set search_path = '' as $body$
    begin
      if auth.uid() is not null and p_org is distinct from app.current_org_id() and not app.is_platform_admin() then
        return null;
      end if;
      return (select a.status from erp.assessments a where a.org_id = p_org and a.id = p_id);
    end $body$
  $fn$;
  revoke execute on function erp.assessment_status(uuid, uuid) from public, anon;
  grant execute on function erp.assessment_status(uuid, uuid) to authenticated, erp_server;
end $mig$;

-- SEC-12 (defence in depth): the rate-limit counter and the lockout check are server-only (docs/platform-foundation.md:
-- "record_login_event / login_allowed: server roles only"). `authenticated` could increment any key, e.g.
-- 'login:id:<someone's e-mail>', and lock that person out of sign-in, if the `app` schema were ever exposed to the Data API.
-- Security definer functions that call them (erp.verify_gate_pass) run as the owner and are unaffected.
revoke execute on function app.rate_limit_hit(text, integer, integer, uuid) from authenticated;
revoke execute on function app.login_allowed(uuid) from authenticated;
