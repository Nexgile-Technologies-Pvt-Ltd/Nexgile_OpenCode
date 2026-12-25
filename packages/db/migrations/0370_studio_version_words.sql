-- #1505: a version for which a person wrote what they changed ends its line in the list of versions, and stays when a project makes room
-- (apps/platform-api/src/studio/projects/sittings.ts; docs/agents/projects.md, "Sittings").
--
-- studio_versions.kept_for has a fourth reason. `words`: a person wrote the message of the version. The canvas writes its messages itself.
alter table studio_versions drop constraint studio_versions_kept_for_check;
alter table studio_versions add constraint studio_versions_kept_for_check check (kept_for <@ array['comparison', 'step', 'pull_request', 'words']) not valid;
alter table studio_versions validate constraint studio_versions_kept_for_check;
