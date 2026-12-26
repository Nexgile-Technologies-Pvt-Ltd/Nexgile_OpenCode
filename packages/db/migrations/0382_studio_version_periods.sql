-- #1683: a project that is full makes room even where the middle of sittings is not enough: one version is left of each hour, each day or each
-- month (apps/platform-api/src/studio/projects/sittings.ts; docs/agents/projects.md, "Room for new versions").
--
-- studio_versions.kept_for has two more reasons. `period`: it is what is left of such a time. It has the changes of several sittings, also those
-- of other people (written_by), so it is in no sitting and has a line of its own in the list. `entry`: the last version in which an entry of the
-- business map stood that somebody took out. Without it nobody would know who had written the entry when it comes back.
alter table studio_versions drop constraint studio_versions_kept_for_check;
alter table studio_versions add constraint studio_versions_kept_for_check check (kept_for <@ array['comparison', 'step', 'pull_request', 'words', 'period', 'entry']) not valid;
alter table studio_versions validate constraint studio_versions_kept_for_check;
