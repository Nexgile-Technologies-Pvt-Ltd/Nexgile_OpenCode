-- DRD-11: a file that was attached to a saved email in Knowledge (apps/platform-api/src/knowledge/attachments.ts).
--
-- knowledge_files.attached_to: the email it was attached to, a file of the same organisation. Null for every other file,
-- and once the email is gone: what was attached to it stays.
--
-- Expand only: a new column without a default, so no table is rewritten. Its index is 0188's, built concurrently.
alter table knowledge_files add column attached_to uuid check (attached_to <> id);
alter table knowledge_files
  add constraint knowledge_files_attached_to_fkey foreign key (org_id, attached_to) references knowledge_files (org_id, id) on delete set null (attached_to) not valid;
alter table knowledge_files validate constraint knowledge_files_attached_to_fkey;
