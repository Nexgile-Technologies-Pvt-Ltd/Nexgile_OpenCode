-- SGN-7, SGN-10: who has a role on a part of a project, and a guest with a role on a project, find nothing in the four tables of connected
-- systems (0401, 0402) that is not of their project (ADR 0027, ADR 0028). The agent does not look in such a system for them,
-- and the routes about its connection are closed to them. The policies keep it so for a read that forgets to ask.
--
-- Expand only: one more policy on each table, for reads of the platform's login.
create policy area_limit on project_connected_systems as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
create policy guest_limit on knowledge_connection_tools as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy guest_limit on connected_system_people as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy guest_limit on connected_system_sign_ins as restrictive for select to nexgile_app using ((select public.guest_open()));
