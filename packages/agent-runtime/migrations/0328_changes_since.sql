-- 0328_changes_since: after a restore, what people had taken away since the copy is taken away again (#2215). docs/agents/restore.md

-- How far the changes of an area lie beside the database too, in the object store, which a restore of the database does not take back.
create table change_notes (
  area_id text primary key references areas (id),
  events int not null check (events >= 0),         -- the last event of the area that was looked at
  notes int not null default 0 check (notes >= 0)  -- how many notes this life of the installation has written for the area
);
insert into change_notes (area_id, events) select id, event_count from areas;

-- After a restore: a life of the installation whose notes an area still has to read, because the copy does not know what stands in them.
create table changes_to_read (
  area_id text not null references areas (id),
  life text not null,                              -- the one of the copy. Those after it are read with it
  after int not null check (after >= 0),           -- the last note that the copy knows
  asked_at timestamptz not null,
  read_at timestamptz,
  unreadable int not null default 0 check (unreadable >= 0), -- notes that nobody could open, because their key is gone from the settings
  primary key (area_id, asked_at)
);

-- What people changed after the copy was made: what the Runtime does again by itself, and what an operator has to look at.
create table changes_since (
  area_id text not null references areas (id),
  life text not null,
  event int not null check (event >= 1),           -- its number in the record of the area in that life
  recovery_id text not null,
  at timestamptz not null,
  type text not null,                              -- as in `area_events`
  actor_kind text not null check (actor_kind in ('person', 'access_key', 'system')),
  actor_id text,
  details jsonb not null,
  state text not null check (state in ('to_do', 'done', 'nothing', 'look')), -- nothing: the copy never had it. look: a person has to do it
  why text,                                        -- a word for why a person has to do it, or why it takes longer
  tried_at timestamptz,
  primary key (area_id, life, event)
);
create index changes_since_recovery_idx on changes_since (area_id, recovery_id, state, at);
create index changes_since_to_do_idx on changes_since (area_id) where state = 'to_do';

grant select, insert, update, delete on change_notes, changes_to_read, changes_since to nexgile_agents;
alter table change_notes enable row level security;
alter table change_notes force row level security;
create policy one_area on change_notes
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table changes_to_read enable row level security;
alter table changes_to_read force row level security;
create policy one_area on changes_to_read
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table changes_since enable row level security;
alter table changes_since force row level security;
create policy one_area on changes_since
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
