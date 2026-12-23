-- SCP-3 (#1050) with SGN-8 (#1082): somebody's deputy decides a change request for them
-- (apps/platform-api/src/specs/change-requests/, docs/specs/deputies.md).
--
-- change_request_decisions.for_user_id: the person a decision was given for by their deputy (`user_id`), and `as_deputy`,
-- which stays when that person's account goes: as on spec_phase_approvals (0236_deputies.sql).
--
-- The decisions of a decided request still never change; the trigger lets a deleted account be set to null in the new
-- column too. Expand only: new columns, one with a constant default (no rewrite); the foreign key and the check are
-- added `not valid` and validated afterwards. The index is in 0244_change_request_deputies_index.sql, built concurrently.
alter table change_request_decisions add column for_user_id uuid;
alter table change_request_decisions add column as_deputy boolean not null default false;
alter table change_request_decisions add constraint change_request_decisions_for_user_fk foreign key (for_user_id) references users(id) on delete set null not valid;
alter table change_request_decisions validate constraint change_request_decisions_for_user_fk;
alter table change_request_decisions add constraint change_request_decisions_deputy_check check (for_user_id is null or (as_deputy and (user_id is null or user_id <> for_user_id))) not valid;
alter table change_request_decisions validate constraint change_request_decisions_deputy_check;

create or replace function change_request_decisions_keep() returns trigger language plpgsql set search_path = pg_catalog, public as $$
declare
  decided text;
  may_change constant text[] := array['user_id', 'for_user_id'];
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from public.change_requests r where r.org_id = new.org_id and r.id = new.request_id and r.decision is not null) then
      raise exception 'a decided change request takes no other decision' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    select r.decision into decided from public.change_requests r where r.org_id = old.org_id and r.id = old.request_id;
    -- without its request (deleted with the project) there is nothing left to keep
    if decided is not null and exists (select 1 from public.spec_projects p where p.org_id = old.org_id and p.id = old.project_id) then
      raise exception 'the decisions of a decided change request are not deleted' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  if to_jsonb(new) - may_change is distinct from to_jsonb(old) - may_change
    or (new.user_id is distinct from old.user_id and new.user_id is not null)
    or (new.for_user_id is distinct from old.for_user_id and new.for_user_id is not null) then
    raise exception 'a decision on a change request does not change' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
