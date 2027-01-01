-- DRF-1 (#2446): the agent that drafts the company map over several sources (docs/cloud/company-map-drafts.md). What it writes are entries of the map, as drafts. Here stands the work
-- itself: what somebody ordered, how far it is, what it asks a person, and what it could not find out. No row of a source is here, and no value of one: names of tables and columns,
-- comments of the catalogue, counts, and sentences of the agent.
--
-- company_draft_runs: one piece of work. person_id: in whose name every source is asked. about: areas and words that somebody typed. model: the model as the connection calls it, null for the
--   programs alone. most_usd: where it stops; usd: spent so far, null when nobody knows the price. state: waiting (it works, or goes on soon), asking (everything that is possible without an
--   answer is done), done, failed, stopped. why: why it ended, or why its agent ended early. steps: what it did, in words of the page with counts. pause: the source for which it waits until
--   next_try_at, because it is away or has answered enough for one day; pauses: so often in a row. left_out: tables that it does not propose, each with the reason. open_points: what it could
--   not find out.
-- company_draft_sources: the sources of a run, by the keys of the map. is_open: as long as a run works, no other one works with the same source.
-- company_draft_work: what a worker that was stopped has found already, and what the agent and its tools said to each other. It is gone when the run ends.
-- company_draft_questions: questions to a person with two to five answers to choose from.
-- company_draft_entries: which entries of the map a run has written, in groups that belong together (part). place: the order in which a person decides on the groups.
--
-- Deleting a person leaves the run without a name. Deleting a source takes its line away, and with it the whole run a minute later, because the texts of a run name the tables of each source;
-- until then nobody is shown it. Kept for 90 days after the end.
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: new tables that the release before this one does not know.
create table company_draft_runs (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  person_id uuid references users (id) on delete set null,
  about jsonb not null check (jsonb_typeof(about) = 'object' and pg_column_size(about) < 20000),
  model text check (char_length(model) between 1 and 200),
  most_usd numeric(10, 4) not null check (most_usd >= 0),
  usd numeric(14, 6) default 0 check (usd >= 0),
  tokens_in bigint not null default 0 check (tokens_in >= 0),
  tokens_out bigint not null default 0 check (tokens_out >= 0),
  asked_model integer not null default 0 check (asked_model >= 0),
  asked_sources integer not null default 0 check (asked_sources >= 0),
  state text not null check (state in ('waiting', 'asking', 'done', 'failed', 'stopped')),
  why text check (char_length(why) between 1 and 40),
  phase text not null check (char_length(phase) between 1 and 40),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  left_out jsonb not null default '[]' check (jsonb_typeof(left_out) = 'array'),
  open_points jsonb not null default '[]' check (jsonb_typeof(open_points) = 'array'),
  tries integer not null default 0 check (tries >= 0),
  held_by text check (char_length(held_by) between 1 and 100),
  held_until timestamptz,
  next_try_at timestamptz,
  pause jsonb check (jsonb_typeof(pause) = 'object' and pg_column_size(pause) < 1000),
  pauses integer not null default 0 check (pauses >= 0),
  created_at timestamptz not null,
  begun_at timestamptz,
  worked_ms bigint not null default 0 check (worked_ms >= 0),
  ended_at timestamptz,
  primary key (org_id, id),
  check ((state = 'waiting') = (next_try_at is not null)),
  check ((state in ('waiting', 'asking')) = (ended_at is null))
);
create index company_draft_runs_newest_idx on company_draft_runs (org_id, created_at desc, id);
create index company_draft_runs_due_idx on company_draft_runs (next_try_at) where state = 'waiting';
create index company_draft_runs_person_idx on company_draft_runs (person_id) where person_id is not null;
create index company_draft_runs_ended_idx on company_draft_runs (ended_at) where ended_at is not null;

create table company_draft_sources (
  org_id uuid not null,
  run_id uuid not null,
  place integer not null check (place >= 0),
  source_key text not null check (char_length(source_key) between 1 and 100),
  connection_id uuid not null,
  is_open boolean not null,
  primary key (org_id, run_id, source_key),
  foreign key (org_id, run_id) references company_draft_runs (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade
);
-- two people begin with the same source at the same moment: one of them does
create unique index company_draft_sources_open_idx on company_draft_sources (org_id, connection_id) where is_open;
create index company_draft_sources_connection_idx on company_draft_sources (org_id, connection_id);

create table company_draft_work (
  org_id uuid not null,
  run_id uuid not null,
  part text not null check (char_length(part) between 1 and 200),
  data jsonb not null,
  primary key (org_id, run_id, part),
  foreign key (org_id, run_id) references company_draft_runs (org_id, id) on delete cascade
);

create table company_draft_questions (
  org_id uuid not null,
  run_id uuid not null,
  id uuid not null,
  place integer not null check (place >= 0),
  asks text not null check (asks in ('which_table', 'agent')),
  question jsonb not null check (jsonb_typeof(question) = 'object' and pg_column_size(question) < 20000),
  asked_at timestamptz not null,
  answer text check (char_length(answer) between 1 and 40),
  answered_by uuid references users (id) on delete set null,
  answered_at timestamptz,
  is_used boolean not null default false,
  primary key (org_id, run_id, id),
  foreign key (org_id, run_id) references company_draft_runs (org_id, id) on delete cascade,
  check ((answer is null) = (answered_at is null))
);
create index company_draft_questions_answered_by_idx on company_draft_questions (answered_by) where answered_by is not null;

create table company_draft_entries (
  org_id uuid not null,
  run_id uuid not null,
  kind text not null check (char_length(kind) between 1 and 20),
  entry_id text not null check (char_length(entry_id) between 1 and 64),
  part text not null check (char_length(part) between 1 and 200),
  title text not null check (char_length(title) between 1 and 200),
  place integer not null check (place >= 0),
  written_at timestamptz not null,
  primary key (org_id, run_id, kind, entry_id),
  foreign key (org_id, run_id) references company_draft_runs (org_id, id) on delete cascade
);
create index company_draft_entries_entry_idx on company_draft_entries (org_id, kind, entry_id);

alter table company_draft_runs enable row level security;
alter table company_draft_runs force row level security;
create policy org_isolation on company_draft_runs using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_draft_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_draft_runs as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_draft_runs as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_draft_sources enable row level security;
alter table company_draft_sources force row level security;
create policy org_isolation on company_draft_sources using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_draft_sources as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_draft_sources as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_draft_sources as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_draft_work enable row level security;
alter table company_draft_work force row level security;
create policy org_isolation on company_draft_work using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_draft_work as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_draft_work as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_draft_work as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_draft_questions enable row level security;
alter table company_draft_questions force row level security;
create policy org_isolation on company_draft_questions using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_draft_questions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_draft_questions as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_draft_questions as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_draft_entries enable row level security;
alter table company_draft_entries force row level security;
create policy org_isolation on company_draft_entries using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_draft_entries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_draft_entries as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_draft_entries as restrictive for select to nexgile_app using ((select public.guest_open()));
