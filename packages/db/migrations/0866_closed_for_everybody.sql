-- RPL-9 (#2550): a project whose system was switched off can only be read, and that holds for everybody who may open it.
--
-- `area_limit` hid the closing from whoever has a role on a part of the new project: the row stands in the new project, and theirs is only a
-- part of that one. Their role on the whole of the old project then stayed what it was, and they went on writing in it.
--
-- So a member finds every closing, as they find every project that is archived; the pages and routes of the new project that say more about it
-- are closed to somebody with a part, as before. A guest finds the closing of a project of theirs and no other.
--
-- Expand only: the same policy with another condition.
alter policy area_limit on parity_closings using (
  (select public.area_open())
  or (select public.guest_open())
  or read_only_project_id in (select public.guest_own_projects()));
