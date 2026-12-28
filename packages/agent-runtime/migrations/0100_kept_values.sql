-- 0100_kept_values: what a workflow keeps from one run for the next one (#2084).
--
-- `kept_values` has one row for each value: under a name of the workflow, and with a key when each customer has one of its own. A list of up
-- to a million entries keeps a digest of each one in `kept_entries` and answers whether something is in it. `kept_changes` says who changed
-- what and why. It is also how the same step of the same run changes a value once.

create table kept_values (
  area_id text not null references areas (id),
  id text not null,
  package text not null,
  workflow text not null,
  name text not null,
  key text not null default '',                    -- hidden:<digest> of one that the area hides, sha256:<digest> of a very long one; empty: one value for all runs
  try_case text not null default '',               -- the case of a try of a draft, which keeps values of its own
  value jsonb,                                     -- null: nothing is kept, or it is a long list
  entries int not null default 0 check (entries >= 0), -- of a long list
  version int not null default 0,                  -- it grows with each change; the second of two people is told
  changed_at timestamptz not null,
  until timestamptz not null,                      -- after it, the next run finds nothing; the newest entry says it for a long list
  primary key (area_id, id),
  unique (area_id, package, workflow, try_case, name, key)
);

create table kept_entries (
  area_id text not null,
  value_id text not null,
  digest text not null,
  until timestamptz not null,
  run_id text,                                     -- which run put it there; the record of the run can be deleted before this row
  request_key text,                                -- the step in this run: when it comes again, the entry was not there before
  primary key (area_id, value_id, digest),
  foreign key (area_id, value_id) references kept_values (area_id, id) on delete cascade,
  check ((run_id is null) = (request_key is null))
);
create index kept_entries_until_idx on kept_entries (area_id, until);

create table kept_changes (
  area_id text not null,
  value_id text not null,
  version int not null check (version > 0),
  does text not null check (does in ('set', 'add', 'put', 'forget')),
  before jsonb,                                    -- null: nothing was kept, or it is about one entry of a list
  after jsonb,                                     -- null: nothing is kept any more, or it is about one entry of a list
  was_there boolean,                               -- of an entry of a list
  person text,                                     -- who corrected it; null: a run changed it
  reason text,                                     -- why, in the words of the person
  run_id text,
  request_key text,                                -- the step in this run: the same step changes the value once
  at timestamptz not null,
  primary key (area_id, value_id, version),
  unique (area_id, run_id, request_key),
  foreign key (area_id, value_id) references kept_values (area_id, id) on delete cascade,
  check ((run_id is null) = (request_key is null)),
  check ((person is null) <> (run_id is null))
);

grant select, insert, update, delete on kept_values to nexgile_agents;
grant select, insert, update, delete on kept_entries to nexgile_agents;
grant select, insert, delete on kept_changes to nexgile_agents;

alter table kept_values enable row level security;
alter table kept_values force row level security;
create policy one_area on kept_values
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table kept_entries enable row level security;
alter table kept_entries force row level security;
create policy one_area on kept_entries
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table kept_changes enable row level security;
alter table kept_changes force row level security;
create policy one_area on kept_changes
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
