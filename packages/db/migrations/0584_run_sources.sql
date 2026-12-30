-- SOU-1 (#2251): a long recovery run reads Knowledge and copied tickets beside the code (docs/specs/recovery-runs.md#what-a-run-reads,
-- apps/platform-api/src/specs/recovery/sources.ts).
--
-- recovery_runs.with_sources: the answers of the run may read what the person who started it may read in Knowledge, and the tickets of the
-- project. Runs that were planned before go on as they began.
--
-- recovery_areas.words: what its files are about, from their names, for a run that reads what people wrote: with these words Knowledge and the
-- tickets are asked what belongs to the area.
--
-- recovery_jobs.kind: `sources` is the answer after the areas that reads the chapters and tickets which no area read.
--
-- recovery_reads: which parts of which file, and which ticket, an answer of the run (message_id) was given; area_id null: it was the answer of
-- the kind `sources`. reading and parts are those of knowledge_reads (0258), which go when an answer ends. chars: the characters that went to the
-- model. No word of a file or a ticket is in it.
--
-- recovery_promises: what a file or a ticket promises and no code does ("Only on paper"). says: the promise in one sentence, as the agent wrote
-- it; quote: the words of the file or the ticket; quote_key: a digest of the place and the words, so that two areas that report the same promise
-- make one row. found_at: an area named the same words as the source of a rule with lines of code, so the product does it after all.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit policies,
-- indexes starting with org_id. Everything goes with the run, a row of a file with the file, a row of a ticket with its copied project. Expand only.
alter table recovery_runs add column with_sources boolean not null default false;
alter table recovery_areas add column words text[] not null default '{}' check (cardinality(words) <= 100);

alter table recovery_jobs drop constraint recovery_jobs_kind_check;
alter table recovery_jobs add constraint recovery_jobs_kind_check check (kind in ('area', 'merge', 'sources')) not valid;
alter table recovery_jobs validate constraint recovery_jobs_kind_check;

create table recovery_reads (
  id uuid primary key,
  org_id uuid not null,
  run_id uuid not null,
  area_id uuid,
  message_id uuid not null,
  file_id uuid,
  reading bigint,
  parts int4multirange not null default '{}',
  tracker_id uuid,
  ticket_key text check (char_length(ticket_key) between 1 and 300),
  chars bigint not null default 0 check (chars >= 0),
  read_at timestamptz not null,
  check (num_nonnulls(file_id, tracker_id) = 1 and (file_id is null) = (reading is null) and (tracker_id is null) = (ticket_key is null)),
  unique nulls not distinct (org_id, run_id, message_id, file_id, reading, tracker_id, ticket_key),
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade,
  foreign key (org_id, area_id) references recovery_areas (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade
);
create index recovery_reads_area_idx on recovery_reads (org_id, area_id) where area_id is not null;
create index recovery_reads_file_idx on recovery_reads (org_id, file_id) where file_id is not null;
create index recovery_reads_tracker_idx on recovery_reads (org_id, tracker_id) where tracker_id is not null;
alter table recovery_reads enable row level security;
alter table recovery_reads force row level security;
create policy org_isolation on recovery_reads
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_reads as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_reads as permissive for select to nexgile_backup using (true);
create policy area_limit on recovery_reads as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.recovery_runs parent where parent.org_id = recovery_reads.org_id and parent.id = recovery_reads.run_id));

create table recovery_promises (
  id uuid primary key,
  org_id uuid not null,
  run_id uuid not null,
  area_id uuid,
  message_id uuid not null,
  says text not null check (char_length(says) between 1 and 500),
  file_id uuid,
  file_version integer check (file_version >= 1),
  tracker_id uuid,
  ticket_key text check (char_length(ticket_key) between 1 and 300),
  comment integer check (comment >= 1),
  label text not null check (char_length(label) between 1 and 1000),
  heading_path text[] not null default '{}',
  quote text not null check (char_length(quote) between 1 and 4000),
  quote_key text not null check (quote_key ~ '^[0-9a-f]{64}$'),
  found_at timestamptz,
  created_at timestamptz not null,
  check (num_nonnulls(file_id, tracker_id) = 1 and (tracker_id is null) = (ticket_key is null) and (comment is null or ticket_key is not null)),
  unique (org_id, run_id, quote_key),
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade,
  foreign key (org_id, area_id) references recovery_areas (org_id, id) on delete set null (area_id),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade
);
create index recovery_promises_area_idx on recovery_promises (org_id, area_id) where area_id is not null;
create index recovery_promises_file_idx on recovery_promises (org_id, file_id) where file_id is not null;
create index recovery_promises_tracker_idx on recovery_promises (org_id, tracker_id) where tracker_id is not null;
alter table recovery_promises enable row level security;
alter table recovery_promises force row level security;
create policy org_isolation on recovery_promises
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_promises as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_promises as permissive for select to nexgile_backup using (true);
create policy area_limit on recovery_promises as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.recovery_runs parent where parent.org_id = recovery_promises.org_id and parent.id = recovery_promises.run_id));
