-- An approval says who gave it, also after that person left the organisation (#1323). The policy `org_members_read`
-- (0005_orgs.sql) shows a person's row only while they are a member, so an approval of two years ago said "Someone".
--
-- The name, and nothing else of the person, for the people of this organisation who gave or withdrew an approval, reopened
-- a phase or sent it back, decided about a change request, or froze a release. No name for a guest who asks (they see the people
-- of their documents), and none once the account is deleted. `apps/platform-api/src/specs/decider-names.ts` is the only caller.
create function decider_name(p_user uuid) returns text
language sql stable security definer set search_path = pg_catalog, public as $$
  select left(u.display_name, 200)
  from (select nullif(current_setting('app.org_id', true), '')::uuid as id) o, public.users u
  where u.id = p_user and u.deleted_at is null and (select public.guest_open())
    and (exists (select 1 from public.change_request_decisions d where p_user in (d.user_id, d.for_user_id) and d.org_id = o.id)
      or exists (select 1 from public.change_requests c where p_user in (c.created_by, c.sent_by, c.done_by) and c.org_id = o.id)
      or exists (select 1 from public.spec_releases r where p_user in (r.created_by, r.frozen_by, r.deleted_by) and r.org_id = o.id)
      or exists (select 1 from public.spec_phase_approvals a where p_user in (a.user_id, a.for_user_id) and a.org_id = o.id)
      or exists (select 1 from public.spec_phase_reopens s where p_user in (s.reopened_by, s.for_user_id) and s.org_id = o.id))
$$;
revoke all on function decider_name(uuid) from public;
grant execute on function decider_name(uuid) to nexgile_app;
