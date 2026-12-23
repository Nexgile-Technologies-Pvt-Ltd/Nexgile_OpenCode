-- DRD-13: knowledge files that are locked (apps/platform-api/src/knowledge/passwords.ts).
--
-- knowledge_files.failed_reason gets three values: `needs_password`, `wrong_password` (the one entered last did not open
-- the file) and `rights_protected` (a company's rights management, which no password opens).
-- knowledge_files.password_tried_at: when a password was entered for the file, the last ten minutes of it, for the limit of
-- five. The password itself is stored nowhere.
--
-- Expand only: a constant default, so the table is not rewritten.
alter table knowledge_files drop constraint knowledge_files_failed_reason_check;
alter table knowledge_files add constraint knowledge_files_failed_reason_check
  check (failed_reason in ('timeout', 'too_large', 'convert_error', 'upload_rejected', 'needs_password', 'wrong_password', 'rights_protected')) not valid;
alter table knowledge_files validate constraint knowledge_files_failed_reason_check;
alter table knowledge_files add column password_tried_at timestamptz[] not null default '{}' check (cardinality(password_tried_at) <= 5);
