-- SSK-2: a project's copy of a skill Nexgile ships records which one it was made from, so the server (never the
-- skill's editable front matter) knows it: `writing-rules/requirements`, `writing-rules/design` and
-- `writing-rules/work-items` are the three writing-rules skills every project has, which its Editors edit and rename
-- but nobody deletes (409 `skill_protected`, apps/platform-api/src/specs/writing-rules.ts). Null on every other row.
--
-- A new nullable column is metadata only (no rewrite). Its check allows every existing row (all null), so it is added
-- `not valid` and validated afterwards, a scan that lets reads and writes go on. The release before this one never
-- reads or writes the column. 0109 adds its unique index, concurrently.
alter table spec_documents add column skill_source text;
alter table spec_documents drop constraint if exists spec_documents_skill_source_check;
alter table spec_documents
  add constraint spec_documents_skill_source_check
  check (skill_source is null or (kind = 'skill' and spec_id is null and skill_source ~ '^[a-z0-9][a-z0-9-]{0,49}/[a-z0-9][a-z0-9-]{0,49}$')) not valid;
alter table spec_documents validate constraint spec_documents_skill_source_check;
