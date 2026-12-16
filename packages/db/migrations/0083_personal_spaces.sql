-- PLT-04, ADR 0014: a person's personal space (apps/platform-api/src/modules/orgs/store.ts, src/authz/authorize.ts).
--
-- A personal space is an organisation with `personal` set: the space of one person, who is its only member and its
-- owner. It holds workspaces, repositories, secrets and specs the way a team's organisation does, so no table but
-- this one knows the difference. authorize() refuses what needs a second person or would hand the space to someone
-- else: invitations, member changes, single sign-on, ownership transfer, and deletion (it goes with the account).
--
-- "Nobody else is in my personal space" is an isolation promise, so two of its rules are kept here as well as in
-- the service:
-- - a personal space never gets a second member (memberships_personal_guard). The service refuses the invitation
--   long before; this is for code that forgets to;
-- - `personal` is written when the row is made and never changes (organizations_personal_guard): a team's
--   organisation with its members cannot become personal, and a personal space does not become a team's by an update.
-- 0084 adds the index that gives a person at most one personal space.
--
-- Both functions run as the role that makes the change. The insert of a membership passes row-level security only
-- inside Db.withOrg of that organisation, where the organisation's row and its memberships are visible.

alter table organizations add column personal boolean not null default false;

create function memberships_personal_guard() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if exists (select 1 from public.organizations o where o.id = new.org_id and o.personal)
    and exists (select 1 from public.memberships m where m.org_id = new.org_id and m.user_id <> new.user_id) then
    raise exception 'a personal space has one member' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function memberships_personal_guard() from public;

create trigger memberships_personal_guard before insert on memberships
  for each row execute function memberships_personal_guard();

create function organizations_personal_guard() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception 'whether an organisation is a personal space does not change' using errcode = '23514';
end
$$;
revoke all on function organizations_personal_guard() from public;

create trigger organizations_personal_guard before update of personal on organizations
  for each row when (old.personal is distinct from new.personal) execute function organizations_personal_guard();
