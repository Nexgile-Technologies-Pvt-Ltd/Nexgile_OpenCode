-- 0015_receivers: the customer's own systems that hear what the Runtime records (CNS-5, #1435).
--
-- Each event that is added is noted for every receiver in the transaction that adds it, and the note goes when the receiver has the
-- event. So nobody waits for a receiver, and one that was away for a day misses nothing. Without a receiver nothing is noted.

create table receivers (
  name text primary key check (name in ('record', 'traces', 'metrics')),
  since timestamptz not null,                      -- it gets what was added after this
  salt bytea not null check (length(salt) = 32),   -- so that nobody can guess from a hash what it was made of
  taken_by text,                                   -- of several programs, the one that sends now
  taken_until timestamptz,
  check ((taken_by is null) = (taken_until is null))
);

-- No key to another table: this row is written with every event, and a key would take a lock on the same row of `areas` or `receivers`
-- each time. An event whose record was deleted in the meantime is not sent.
create table unsent_events (
  area_id text not null,
  receiver text not null,
  id bigint generated always as identity,          -- within a run in the order of its events
  run_id text,                                     -- null: an event of the area
  number int not null,
  at timestamptz not null,
  primary key (area_id, receiver, id)
);

create function note_unsent_event() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'run_events' then
    insert into unsent_events (area_id, receiver, run_id, number, at) select new.area_id, r.name, new.run_id, new.number, new.at from receivers r;
  else
    -- what people change in an area is no work of an agent: it has no span and no number
    insert into unsent_events (area_id, receiver, run_id, number, at) select new.area_id, r.name, null, new.number, new.at from receivers r where r.name = 'record';
  end if;
  return null;
end
$$;
create trigger run_events_unsent after insert on run_events for each row execute function note_unsent_event();
create trigger area_events_unsent after insert on area_events for each row execute function note_unsent_event();

grant select, insert, update, delete on receivers to nexgile_agents;
grant select, insert, delete on unsent_events to nexgile_agents;

alter table unsent_events enable row level security;
alter table unsent_events force row level security;
create policy one_area on unsent_events
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
