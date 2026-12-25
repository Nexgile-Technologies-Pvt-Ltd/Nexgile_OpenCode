-- 0008_record_lists: the signed lists of the record (RTM-8, #1374). Whoever may change every row of this database could write
-- the events of a run again with new digests. Once an hour the last digest of each run goes into a list that is signed with a
-- key that is never here, and a copy of the list lies in another place.

-- How many events of the run are on a list. Numbers and not times, because the clock of a machine can go backwards.
alter table runs add column listed_count int not null default 0 check (listed_count >= 0);
create index runs_unlisted_idx on runs (area_id, id) where event_count > listed_count;

create table record_lists (
  area_id text not null references areas (id),
  number int not null check (number >= 1),         -- without a gap within the area
  at timestamptz not null,
  run_count int not null check (run_count >= 0),
  area_event_number int not null check (area_event_number >= 0), -- the end of area_events
  area_event_digest text,
  previous_digest text,                            -- of the list before it
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  key_id text not null,                            -- the public key that shows that the signature is right
  signature bytea not null,
  primary key (area_id, number),
  check ((number = 1) = (previous_digest is null)),
  check ((area_event_number = 0) = (area_event_digest is null))
);

-- The runs of a list. No key to `runs`: a run that somebody took away has to stay on its lists.
create table record_list_runs (
  area_id text not null,
  run_id text not null,
  list_number int not null,
  event_number int not null check (event_number >= 1),
  event_digest text not null,
  primary key (area_id, run_id, list_number),
  foreign key (area_id, list_number) references record_lists (area_id, number)
);
create index record_list_runs_list_idx on record_list_runs (area_id, list_number, run_id);

grant select, insert on record_lists, record_list_runs to nexgile_agents;

alter table record_lists enable row level security;
alter table record_lists force row level security;
create policy one_area on record_lists
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table record_list_runs enable row level security;
alter table record_list_runs force row level security;
create policy one_area on record_list_runs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
