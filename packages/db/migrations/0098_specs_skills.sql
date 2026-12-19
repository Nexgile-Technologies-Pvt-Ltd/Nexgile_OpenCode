-- SSK-1: project skills of the Specs agent are project documents of kind `skill` (no spec, a name), written, versioned,
-- commented and searched like every other document (apps/platform-api/src/specs/project-docs.ts, docs/specs/skills.md).
--
-- The kind check of 0012 gets `skill`. The new check allows every row the old one did, so it is added `not valid`
-- (no scan under the table's lock) and validated afterwards (a scan that lets reads and writes go on). The release
-- before this one never writes a skill, so it works with either check.
--
-- A skill's name is its folder in a repository (`.nexgile/skills/<name>/SKILL.md`), not a file of the steering folder,
-- so it is unique among the project's skills only: 0012's `spec_documents_project_kind_name_key` (project, kind,
-- name) already holds that rule, deleted skills included, so a name stays taken until `specs.purge` removes the
-- deleted skill (30 days). 0045's index (one name across product and steering documents) stays as it is.
alter table spec_documents drop constraint if exists spec_documents_kind_check;
alter table spec_documents
  add constraint spec_documents_kind_check
  check (kind in ('requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design', 'skill')) not valid;
alter table spec_documents validate constraint spec_documents_kind_check;
