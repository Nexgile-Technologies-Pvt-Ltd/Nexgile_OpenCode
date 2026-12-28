-- 0116_written_files: a program writes files from data, by a step of a workflow or for an agent (FIL-4, #2025). A file with the name of an earlier one in the
-- same case is its next version, and the earlier one stays as it was.

alter table files drop constraint files_given_as_check;
alter table files add constraint files_given_as_check check (given_as in ('person', 'api', 'event', 'connection', 'agent', 'workflow')) not valid;
alter table files validate constraint files_given_as_check;
-- Counted from 1. Null: no such program has written it.
alter table files add column version integer;
-- The template of the package. Null: it was written from a text or from a list.
alter table files add column template text;
-- Of a PDF: the file that it was made of
alter table files add column made_from text;
alter table files add constraint files_written_check check (version is null and template is null and made_from is null or version > 0 and step is not null and case_id is not null) not valid;
alter table files validate constraint files_written_check;
create unique index files_versions on files (area_id, case_id, name, version) where version is not null;
