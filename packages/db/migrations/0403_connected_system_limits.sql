-- What a guest of a project, and somebody with a role on a part of a project, see of the systems a project's agent asks over MCP
-- (0401_connected_systems.sql, 0402_connected_system_people.sql): nothing, as docs/specs/other-systems.md says of their agent.
--
-- The service does not ask such a system for them already. These are the restrictive policies that every table of an organisation
-- has beside that, so that a read that forgets to ask shows nothing either (docs/adr/0027-project-areas.md,
-- docs/adr/0028-guests-of-a-project.md): `area_limit` on the table that names a project, `guest_limit` on the three that belong to
-- the organisation, as `knowledge_connections` has it.
--
-- Expand only: four policies.
create policy area_limit on project_connected_systems as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
create policy guest_limit on knowledge_connection_tools as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy guest_limit on connected_system_people as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy guest_limit on connected_system_sign_ins as restrictive for select to nexgile_app using ((select public.guest_open()));
