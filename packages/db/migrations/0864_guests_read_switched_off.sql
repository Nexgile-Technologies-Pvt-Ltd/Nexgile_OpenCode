-- RPL-9 (#2550): a guest with a role on a project reads that its system was switched off, as its members do. Until now the closing was
-- hidden from them, and the project said no more than that they may not write in it.
--
-- `area_limit` (the migration project_area_policies) shows somebody with a part the closing of its project: `area_projects()`. For a
-- guest that function answers every other project (the migration guest_projects), so that condition is now for people without a role as
-- a guest, and a guest has one of their own.
--
-- Expand only: the same policy with another condition.
alter policy area_limit on parity_closings using (
  (select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[])
  or ((select public.guest_open()) and read_only_project_id in (select public.area_projects()))
  or read_only_project_id in (select public.guest_own_projects()));
