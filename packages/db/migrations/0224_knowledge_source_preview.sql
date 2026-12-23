-- SRC-3.2 (#899): what a person sees before a place of a connected system is copied, and confirms
-- (apps/platform-api/src/knowledge/connections/choose.ts, knowledge/sync-preview.ts).
--
-- knowledge_sync_runs: a run with `preview` lists everything and then stops in the state `counted`, before the first copy.
-- `found` has the numbers by type and by reason. Once a person confirms them (`confirmed_at`, `confirmed_by`), the same run
-- copies what it listed. `filters` are the ones it was listed with; the source takes them over when they are confirmed. A
-- count nobody confirms ends after a day, and its list of originals is deleted.
-- knowledge_sources: `place`, the chosen place as a person knows it (`{"names": [...], "url": …}`), to show it. The state
-- `preview` says that nothing of the source was confirmed yet, so nothing is scheduled and nothing copied.
--
-- People: confirmed_by becomes null when the person is deleted. Expand only: columns that are nullable or have a constant
-- default; the foreign key is added `not valid` and validated afterwards. No row is rewritten.
alter table knowledge_sync_runs add column preview boolean not null default false;
alter table knowledge_sync_runs add column filters jsonb check (jsonb_typeof(filters) = 'object' and octet_length(filters::text) <= 65536);
alter table knowledge_sync_runs add column found jsonb check (jsonb_typeof(found) = 'object' and octet_length(found::text) <= 65536);
alter table knowledge_sync_runs add column counted_at timestamptz;
alter table knowledge_sync_runs add column confirmed_at timestamptz;
alter table knowledge_sync_runs add column confirmed_by uuid;
alter table knowledge_sync_runs add constraint knowledge_sync_runs_confirmed_by_fk foreign key (confirmed_by) references users (id) on delete set null not valid;
alter table knowledge_sync_runs validate constraint knowledge_sync_runs_confirmed_by_fk;

alter table knowledge_sources add column place jsonb check (jsonb_typeof(place) = 'object' and octet_length(place::text) <= 32768);
