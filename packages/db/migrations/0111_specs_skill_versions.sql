-- SSK-3.1: which version of a built-in skill a project's copy holds, and which one its team chose to keep.
--
-- `skill_source_version`: the catalogue version the copy's text was made from or last updated to (the file's
-- `version`); null on a copy made before versions (SSK-2.1's writing rules), which the app reads as version 1.
-- `skill_kept_version`: the version a person answered **Keep mine** to; the notice "A newer version is available"
-- shows again only for a higher one. Both are null on every row that is not a copy (`skill_source` null).
--
-- New nullable columns are metadata only (no rewrite). Their check allows every existing row (all null), so it is
-- added `not valid` and validated afterwards, a scan that lets reads and writes go on. The release before this one
-- never reads or writes them.
alter table spec_documents add column if not exists skill_source_version integer;
alter table spec_documents add column if not exists skill_kept_version integer;
alter table spec_documents drop constraint if exists spec_documents_skill_versions_check;
alter table spec_documents add constraint spec_documents_skill_versions_check
  check ((skill_source_version is null or (skill_source is not null and skill_source_version > 0))
     and (skill_kept_version is null or (skill_source is not null and skill_kept_version > 0))) not valid;
alter table spec_documents validate constraint spec_documents_skill_versions_check;
