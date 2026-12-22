-- SRC-5 (#903): keeping the files of a connected source up to date (apps/platform-api/src/knowledge/sync.ts).
--
-- knowledge_sync_runs: one pass over a source: `full` lists everything there, `changes` what changed since the last
-- pass. `step` goes up with each job of the run and `holder` names the job that may write for it, so two workers never
-- both do; `page_marker` is where the listing goes on, encrypted (it can be an address with a token), and null once the
-- run ended. `next_step_at` is when its next job is due: a run without one long after that is lost. One open run per
-- source.
--
-- knowledge_sync_items: what the last run that listed an original has to do with it, or did. One row per original of the
-- source; rows of what went well are removed when a run ends, so what stays are the originals that were left out or
-- failed, with the reason. `item` is what the source said of the original: its name, folders, address and version.
--
-- knowledge_sources: `change_marker`, where the next `changes` run starts (encrypted, set only when a run ended well);
-- when a run last ended well; when the next one is due and how often; when a person last asked for one.
-- knowledge_files: `source_listed`, a digest of what the source said of the original when the copy was made, so a
-- listing knows an unchanged file without reading it.
--
-- People: asked_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled and
-- forced, the org_isolation, platform_roles and backup_read policies, keys starting with org_id. Everything goes with the
-- source, or with the organisation. Expand only: new tables, and columns that are nullable or have a constant default.
-- The indexes on tables that exist are 0171's, built concurrently.
create table knowledge_sync_runs (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  source_id uuid not null,
  kind text not null check (kind in ('full', 'changes')),
  -- `listing` and `copying` while it runs, then `done`, `failed` or `stopped` (the API checks the names it knows).
  state text not null default 'listing' check (state ~ '^[a-z][a-z0-9_]{0,39}$'),
  step integer not null default 1 check (step >= 1),
  holder text check (char_length(holder) <= 100),
  page_marker bytea,
  next_step_at timestamptz not null,
  listed integer not null default 0,
  added integer not null default 0,
  changed integer not null default 0,
  -- Only its name, folder or address changed, or it is back at the source.
  updated integer not null default 0,
  unchanged integer not null default 0,
  withdrawn integer not null default 0,
  left_out integer not null default 0,
  failed integer not null default 0,
  bytes bigint not null default 0,
  error_code text check (error_code ~ '^[a-z][a-z0-9_]{0,59}$'),
  -- The person who asked for it; null for the schedule.
  asked_by uuid references users (id) on delete set null,
  started_at timestamptz not null,
  finished_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete cascade
);
create unique index knowledge_sync_runs_open on knowledge_sync_runs (org_id, source_id) where finished_at is null;
create index knowledge_sync_runs_source on knowledge_sync_runs (org_id, source_id, started_at desc);
alter table knowledge_sync_runs enable row level security;
alter table knowledge_sync_runs force row level security;
create policy org_isolation on knowledge_sync_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_sync_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_sync_runs as permissive for select to nexgile_backup using (true);

create table knowledge_sync_items (
  org_id uuid not null references organizations (id) on delete cascade,
  source_id uuid not null,
  external_id text not null check (char_length(external_id) between 1 and 500),
  -- The last run that listed it.
  run_id uuid not null,
  action text not null check (action in ('copy', 'withdraw')),
  -- `pending`, then the name of the run's count it went into.
  state text not null default 'pending' check (state ~ '^[a-z][a-z0-9_]{0,39}$'),
  item jsonb not null default '{}'::jsonb check (octet_length(item::text) <= 32768),
  attempts integer not null default 0 check (attempts >= 0),
  error_code text check (error_code ~ '^[a-z][a-z0-9_]{0,59}$'),
  -- A failure that may be gone by the next run, which then tries it again.
  again boolean not null default false,
  primary key (org_id, source_id, external_id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references knowledge_sync_runs (org_id, id) on delete cascade
);
create index knowledge_sync_items_run on knowledge_sync_items (org_id, run_id, state, external_id);
alter table knowledge_sync_items enable row level security;
alter table knowledge_sync_items force row level security;
create policy org_isolation on knowledge_sync_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_sync_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_sync_items as permissive for select to nexgile_backup using (true);

alter table knowledge_sources add column change_marker bytea;
alter table knowledge_sources add column synced_at timestamptz;
alter table knowledge_sources add column next_sync_at timestamptz;
alter table knowledge_sources add column sync_every_minutes integer not null default 60 check (sync_every_minutes between 15 and 1440);
alter table knowledge_sources add column sync_asked_at timestamptz;

alter table knowledge_files add column source_listed text check (char_length(source_listed) <= 64);
