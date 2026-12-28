-- 0110_connection_tests: what the last test of a connection found, since when a system refuses its sign-in, and which runs wait until it is
-- repaired (CNX-1, #2009). No secret is here, and nothing that a run read or did.

create table connection_tests (
  area_id text not null,
  connection text not null,
  tested_what text not null,                       -- a keyed digest of its settings, its secret and its account. When it is another one by now, this says nothing about it
  is_ok boolean not null,
  result json not null,                            -- the lines of the test, as its page shows them
  tested_by text,                                  -- null: the Runtime itself, after a run was refused
  tested_at timestamptz not null,                  -- when it began
  good_at timestamptz,                             -- the last one that was good
  refused_since timestamptz,                       -- runs that need it wait. Null: they do not
  look_at timestamptz,                             -- when the Runtime tests it again by itself
  looks int not null default 0,                    -- how often it has done so since it was refused or changed
  primary key (area_id, connection),
  foreign key (area_id, connection) references connections (area_id, name) on delete cascade
);
create index connection_tests_refused_idx on connection_tests (look_at) where refused_since is not null;

-- The requests that wait until a connection works again, or is there at all. Its name is no foreign key for that reason.
create table connection_waits (
  area_id text not null,
  id text not null,                                -- the name of the signal that the run gets
  connection text not null,
  kind text not null,                              -- the package needs one of this kind
  is_missing boolean not null,                     -- the settings have none with this name, or one of another kind
  run_id text not null,
  request_key text not null,
  since timestamptz not null,
  told_at timestamptz,                             -- the signal is on its way. Then the row goes
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create unique index connection_waits_request_idx on connection_waits (area_id, run_id, request_key, connection) where told_at is null;
create index connection_waits_run_idx on connection_waits (area_id, run_id);
create index connection_waits_connection_idx on connection_waits (area_id, connection, kind);

grant select, insert, update, delete on connection_tests, connection_waits to nexgile_agents;

alter table connection_tests enable row level security;
alter table connection_tests force row level security;
create policy one_area on connection_tests
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table connection_waits enable row level security;
alter table connection_waits force row level security;
create policy one_area on connection_waits
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
