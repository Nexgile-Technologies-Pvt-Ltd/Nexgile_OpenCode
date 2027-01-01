-- ONE-3 (#2443): records of two sources that mean the same thing and have no number in common (docs/agents/matching.md). What two lists are compared by is an entry of the
-- company map. Here stands what happened with it.
--
-- company_match_runs: one match, from "start it" to what came out. gist: a digest of what was compared and by which borders, so that numbers are never shown for another match.
--   connection_ids: the two sources; whoever may not ask both sees nothing of it. why: a person pressed it, or it was night. step: how far it is. kind: all records, only the new
--   ones, or nothing was new. numbers and news: counts alone. reason and details: why there is nothing, with names of the map and numbers in it, never a value of a source.
--   Kept for 90 days.
-- company_match_keeps: a person wants the pairs of a match to be kept, and made again each night, with the rights of person_id, always. before: what the last match leaves for
--   the next one: how many records there were, the time of the last change, and how much each comparison says (numbers). paused: why it does not go on; then no pair is kept.
-- company_match_pairs: the keys of the pairs, up to 500 together, encrypted with the key of the organisation and bound to the match and to this row. Nothing else of a record.
--
-- Deleting a source takes everything of its matches with it, deleting a person the pairs that were kept with their rights.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: new tables that the release before this one does not know.
create table company_match_runs (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  entry_id text not null check (char_length(entry_id) between 1 and 64),
  gist text not null check (char_length(gist) = 64),
  from_connection_id uuid not null,
  to_connection_id uuid not null,
  why text not null check (why in ('person', 'night')),
  person_id uuid references users (id) on delete set null,
  state text not null check (state in ('waiting', 'done', 'failed', 'stopped')),
  step jsonb check (jsonb_typeof(step) = 'object'),
  kind text check (kind in ('all', 'new', 'nothing')),
  numbers jsonb check (jsonb_typeof(numbers) = 'object'),
  news jsonb check (jsonb_typeof(news) = 'object'),
  reason text check (char_length(reason) between 1 and 40),
  details jsonb check (jsonb_typeof(details) = 'object'),
  tries integer not null default 0 check (tries >= 0),
  held_by text check (char_length(held_by) between 1 and 100),
  held_until timestamptz,
  next_try_at timestamptz,
  created_at timestamptz not null,
  begun_at timestamptz,
  ended_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, from_connection_id) references data_connections (org_id, id) on delete cascade,
  foreign key (org_id, to_connection_id) references data_connections (org_id, id) on delete cascade,
  check ((state = 'waiting') = (next_try_at is not null)),
  check ((state = 'waiting') = (ended_at is null)),
  check ((state = 'done') = (kind is not null))
);
-- one match of an entry goes on at a time
create unique index company_match_runs_waiting_idx on company_match_runs (org_id, entry_id) where state = 'waiting';
create index company_match_runs_due_idx on company_match_runs (next_try_at) where state = 'waiting';
create index company_match_runs_entry_idx on company_match_runs (org_id, entry_id, id desc);
create index company_match_runs_from_idx on company_match_runs (org_id, from_connection_id);
create index company_match_runs_to_idx on company_match_runs (org_id, to_connection_id);
create index company_match_runs_person_idx on company_match_runs (person_id) where person_id is not null;
create index company_match_runs_ended_idx on company_match_runs (ended_at) where ended_at is not null;

create table company_match_keeps (
  org_id uuid not null references organizations (id) on delete cascade,
  entry_id text not null check (char_length(entry_id) between 1 and 64),
  gist text not null check (char_length(gist) = 64),
  from_connection_id uuid not null,
  to_connection_id uuid not null,
  person_id uuid not null references users (id) on delete cascade,
  since timestamptz not null,
  paused text check (paused in ('no_right', 'entry')),
  before jsonb check (jsonb_typeof(before) = 'object'),
  numbers jsonb check (jsonb_typeof(numbers) = 'object'),
  matched_at timestamptz,
  full_at timestamptz,
  next_at timestamptz,
  primary key (org_id, entry_id),
  foreign key (org_id, from_connection_id) references data_connections (org_id, id) on delete cascade,
  foreign key (org_id, to_connection_id) references data_connections (org_id, id) on delete cascade,
  check ((paused is null) = (next_at is not null))
);
create index company_match_keeps_due_idx on company_match_keeps (next_at) where next_at is not null;
create index company_match_keeps_from_idx on company_match_keeps (org_id, from_connection_id);
create index company_match_keeps_to_idx on company_match_keeps (org_id, to_connection_id);
create index company_match_keeps_person_idx on company_match_keeps (person_id);

create table company_match_pairs (
  org_id uuid not null,
  id uuid not null,
  entry_id text not null,
  result text not null check (result in ('same', 'look')),
  pairs integer not null check (pairs between 1 and 500),
  pairs_encrypted bytea not null,
  primary key (org_id, id),
  foreign key (org_id, entry_id) references company_match_keeps (org_id, entry_id) on delete cascade
);
create index company_match_pairs_entry_idx on company_match_pairs (org_id, entry_id, result, id);

alter table company_match_runs enable row level security;
alter table company_match_runs force row level security;
create policy org_isolation on company_match_runs using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_match_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_match_runs as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_match_runs as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_match_keeps enable row level security;
alter table company_match_keeps force row level security;
create policy org_isolation on company_match_keeps using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_match_keeps as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_match_keeps as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_match_keeps as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_match_pairs enable row level security;
alter table company_match_pairs force row level security;
create policy org_isolation on company_match_pairs using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_match_pairs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_match_pairs as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_match_pairs as restrictive for select to nexgile_app using ((select public.guest_open()));
