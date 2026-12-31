-- TOL-3 (#2152): who may not open a project of Studio gets nothing of the texts that a model proposed for its tools, also not in the export of
-- the organisation (docs/agents/project-members.md). 0676 left these two policies out; they are those of every other table below a project (0445).
--
-- Expand only: two policies on two tables that are empty or small.
create policy project_access on studio_tool_text_rounds as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));
create policy project_access on studio_tool_text_proposals as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or exists (select 1 from public.studio_tool_text_rounds parent where parent.org_id = studio_tool_text_proposals.org_id and parent.id = studio_tool_text_proposals.round_id));
