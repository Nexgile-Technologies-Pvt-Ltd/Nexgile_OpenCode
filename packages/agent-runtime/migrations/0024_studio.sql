-- 0024_studio: the connection with Nexgile Studio (STU-12, #1413). docs/agents/connect-studio.md says what goes over it.
--
-- The Runtime calls Studio, and nobody calls the Runtime. Every program of a Runtime reads the same key here.

create table studio_link (
  only_one boolean primary key default true check (only_one), -- a Runtime belongs to one organisation of Studio
  runtime_id text not null,                        -- its id in the Studio of the settings
  name text not null,                              -- what the people in Studio call it, and their organisation
  organization text not null,
  public_key text not null check (public_key ~ '^[A-Za-z0-9_-]{43}$'),
  private_key bytea not null,                      -- encrypted with the key `key_id` of the settings
  key_id text not null,
  paired_by text not null,                         -- who gave the command: the login on the server, or the name they wrote
  paired_at timestamptz not null,
  heard_at timestamptz,                            -- the last answer
  refused text check (refused ~ '^[a-z][a-z_]{0,59}$'), -- why Studio does not hear it any more, such as `runtime_unknown`
  refused_at timestamptz,
  clock_behind_ms bigint not null default 0,       -- how far the clock of this server is behind Studio's
  releases_digest text check (releases_digest ~ '^[0-9a-f]{64}$'),
  releases jsonb not null default '[]',            -- which releases the organisation has, as Studio said last
  check ((refused is null) = (refused_at is null))
);

grant select, insert, update, delete on studio_link to nexgile_agents;

-- What Studio hears of the work: how many runs a package had in an area on a day, how they ended, and what the models cost. Each event is
-- counted once, in the transaction that deletes its note, so a day without Studio, a restart and a deleted record leave the numbers as
-- they are. Runs for tests are not in them.
create table studio_days (
  area_id text not null references areas (id),
  day date not null,                               -- in the time zone of the area
  package text not null,
  started int not null default 0 check (started >= 0), -- without the runs that a run starts
  done int not null default 0 check (done >= 0),   -- how runs ended on this day, also those that a person lets go on later
  failed int not null default 0 check (failed >= 0),
  canceled int not null default 0 check (canceled >= 0),
  overdue int not null default 0 check (overdue >= 0),
  cost_usd numeric(24, 12) not null default 0 check (cost_usd >= 0), -- of the model calls of the day; the smallest are far below a cent
  version int not null default 1,                  -- goes up with each change
  told int not null default 0,                     -- the version that Studio has
  primary key (area_id, day, package)
);
create index studio_days_untold_idx on studio_days (day) where told < version;

grant select, insert, update, delete on studio_days to nexgile_agents;

alter table studio_days enable row level security;
alter table studio_days force row level security;
create policy one_area on studio_days
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- The numbers come from the events, as those for the customer's own system do (0015). `studio` needs three kinds of them, and gets no note of the others.
alter table receivers drop constraint receivers_name_check;
alter table receivers add constraint receivers_name_check check (name in ('record', 'traces', 'metrics', 'studio'));

create or replace function note_unsent_event() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'run_events' then
    insert into unsent_events (area_id, receiver, run_id, number, at) select new.area_id, r.name, new.run_id, new.number, new.at from receivers r
      where r.name <> 'studio' or new.type in ('run.started', 'model.called', 'run.finished');
  else
    -- what people change in an area is no work of an agent: it has no span and no number
    insert into unsent_events (area_id, receiver, run_id, number, at) select new.area_id, r.name, null, new.number, new.at from receivers r where r.name = 'record';
  end if;
  return null;
end
$$;
