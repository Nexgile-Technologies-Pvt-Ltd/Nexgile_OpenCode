-- TRC-4: from which and until which day what a knowledge file says holds (apps/platform-api/src/knowledge/validity).
--
-- A day is a calendar day in the organisation's time zone (organizations.settings, `timeZone`; without one, UTC), and both
-- days belong to the period.
--
-- knowledge_files.valid_from, valid_to: what counts: what a person said (valid_set_at is set, also when they said that the
--     file has no such days), else what the source says (valid_source_from, valid_source_to: columns of a SharePoint library,
--     or a script). A new version of the file changes none of it.
--   valid_set_at, valid_set_by: when a person said it, and who.
--   valid_found_from, valid_found_to, valid_found_words: the days the text's first page names, with the words that say so. A
--     proposal only: it counts once a person confirms it. valid_answered: a person has answered it.
--   valid_read: the version of the rules (validity/find.ts) by which the current text was read for them; 0: not yet. The job
--     knowledge.validity_read takes those files, so the files from before are read after this migration without another step.
--
-- requirement_sources: valid_from, valid_to, valid_set_at, valid_set_by: the same for the one passage a source quotes, by a
--     person. While valid_set_at is set they count instead of the file's.
--   valid_seen_to, valid_seen_step: the end of which a person said that the place still holds, and whether that was before it
--     (ending) or after it (ended). Another end, or the day after it, is asked about again.
--   valid_told_to, valid_told_step: the same for what people were told of, so that each is told once.
--
-- knowledge_connections.valid_from_column, valid_to_column: the columns of a SharePoint library that hold the two days, by
--     their internal names, where an Admin said so. valid_columns_at: when that changed; a run that began before it is
--     followed by one that lists everything again.
--
-- Expand only: new columns, one with a constant default each (no rewrite); the checks and foreign keys are added `not valid`
-- and validated afterwards. The indexes are in 0272_knowledge_validity_indexes.sql, built concurrently.
alter table knowledge_files add column valid_from date;
alter table knowledge_files add column valid_to date;
alter table knowledge_files add column valid_set_at timestamptz;
alter table knowledge_files add column valid_set_by uuid;
alter table knowledge_files add column valid_source_from date;
alter table knowledge_files add column valid_source_to date;
alter table knowledge_files add column valid_found_from date;
alter table knowledge_files add column valid_found_to date;
alter table knowledge_files add column valid_found_words text check (length(valid_found_words) <= 200);
alter table knowledge_files add column valid_answered boolean not null default false;
alter table knowledge_files add column valid_read integer not null default 0;
alter table knowledge_files add constraint knowledge_files_valid_check check (valid_from <= valid_to and valid_source_from <= valid_source_to and valid_found_from <= valid_found_to) not valid;
alter table knowledge_files validate constraint knowledge_files_valid_check;
alter table knowledge_files add constraint knowledge_files_valid_set_by_fkey foreign key (valid_set_by) references users (id) on delete set null not valid;
alter table knowledge_files validate constraint knowledge_files_valid_set_by_fkey;

alter table requirement_sources add column valid_from date;
alter table requirement_sources add column valid_to date;
alter table requirement_sources add column valid_set_at timestamptz;
alter table requirement_sources add column valid_set_by uuid;
alter table requirement_sources add column valid_seen_to date;
alter table requirement_sources add column valid_seen_step text check (valid_seen_step in ('ending', 'ended'));
alter table requirement_sources add column valid_told_to date;
alter table requirement_sources add column valid_told_step text check (valid_told_step in ('ending', 'ended'));
alter table requirement_sources add constraint requirement_sources_valid_check check (valid_from <= valid_to) not valid;
alter table requirement_sources validate constraint requirement_sources_valid_check;
alter table requirement_sources add constraint requirement_sources_valid_set_by_fkey foreign key (valid_set_by) references users (id) on delete set null not valid;
alter table requirement_sources validate constraint requirement_sources_valid_set_by_fkey;

alter table knowledge_connections add column valid_from_column text check (length(valid_from_column) between 1 and 64);
alter table knowledge_connections add column valid_to_column text check (length(valid_to_column) between 1 and 64);
alter table knowledge_connections add column valid_columns_at timestamptz;
