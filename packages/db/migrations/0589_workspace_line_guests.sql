-- TIM-4 (#2264): a guest with a role on a whole project sees their own requests in the line for a workspace, and nobody else's, so that they can take one
-- out of it, change it or read its place (0577_workspace_line.sql, 0301_guest_projects.sql).
alter policy guest_limit on workspace_line using ((select public.guest_open()) or user_id = (select public.area_viewer()));
