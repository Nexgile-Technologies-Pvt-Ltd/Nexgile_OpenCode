-- LST (#2305): a link that was sent before an organisation changed its URL name still leads there. `/me` tells a person which names
-- their organisations had before, and the list of a guest's organisations does the same.
--
-- Until now only the organisation itself read its names (`org_isolation`). Its members and its guests read them now too: each of them
-- came by such a name. Nobody else does.
--
-- Expand only: one more policy, and only for reading.
create policy own_orgs_read on org_slugs for select using (
  org_id in (select m.org_id from memberships m where m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  or org_id in (select g.org_id from public.guest_orgs() g));
