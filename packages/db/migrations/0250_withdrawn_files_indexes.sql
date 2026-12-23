-- migrate: no-transaction
-- TRC-3: the withdrawn files of an organisation, which each search looks for; the files whose withdrawal, or whose return, the
-- people of their requirements were not told of yet; and who marked one, for the foreign key's `set null`. Built concurrently
-- so that writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid index
-- and the file runs again from the top.
drop index concurrently if exists knowledge_files_withdrawn;
create index concurrently knowledge_files_withdrawn on knowledge_files (org_id, project_id) where source_state = 'withdrawn';
drop index concurrently if exists knowledge_files_withdrawal_untold;
create index concurrently knowledge_files_withdrawal_untold on knowledge_files (withdrawn_at)
  where withdrawn_at is not null and (source_state is not distinct from 'withdrawn') = (withdrawn_told_at is null);
drop index concurrently if exists knowledge_files_withdrawn_by;
create index concurrently knowledge_files_withdrawn_by on knowledge_files (withdrawn_by) where withdrawn_by is not null;
