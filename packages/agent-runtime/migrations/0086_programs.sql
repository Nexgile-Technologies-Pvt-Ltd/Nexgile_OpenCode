-- 0086_programs: other programs follow the runs of an area, and are called when one waits for a person or is over (OPN-2, #2058).
--
-- `run_news` puts the events of all runs of an area into one order, so that a program can say how far it has read. An event cannot get its number
-- there when it is written: of two runs, the one that began to write first may be done last, and whoever has read further would miss it. So the
-- trigger only notes it, and right afterwards one program after the other gives the numbers, always in a transaction of its own.

create table run_news_areas (
  area_id text primary key references areas (id),
  series text not null,                            -- the numbers begin anew after a restore, and then an old one means nothing
  last bigint not null default 0,                  -- the last number that was given
  kept_from bigint not null default 1,             -- what is older was deleted after its time
  since timestamptz not null
);

-- No key to another table, as in `unsent_events`: a row is written with every event
create table run_news_unnumbered (
  area_id text not null,
  id bigint generated always as identity,          -- within a run in the order of its events
  run_id text not null,
  number int not null,
  type text not null,
  at timestamptz not null,
  digest text not null,                            -- of the event
  result text,                                     -- of an event that has one, such as `done`
  primary key (area_id, id)
);

create table run_news (
  area_id text not null,
  position bigint not null,
  run_id text not null,
  number int not null,
  type text not null,
  at timestamptz not null,
  primary key (area_id, position)
);

create function note_run_news() returns trigger language plpgsql as $$
begin
  insert into run_news_unnumbered (area_id, run_id, number, type, at, digest, result)
    select new.area_id, new.run_id, new.number, new.type, new.at, new.digest, new.details->>'result' from run_news_areas a where a.area_id = new.area_id;
  return null;
end
$$;
create trigger run_events_news after insert on run_events for each row execute function note_run_news();

-- An address that is called, or a host at which the start of a run may name one
create table webhooks (
  area_id text not null references areas (id),
  id text not null,
  kind text not null check (kind in ('address', 'host')),
  address text not null check (length(address) between 1 and 2000),
  events jsonb not null default '[]',              -- empty for a host: the start says which
  workflows jsonb,                                 -- such as `refunds.refund`; null: all of them
  with_output boolean not null default false,      -- also what a run brought out
  version int not null default 1,                  -- counts the changes: whoever has an older one before them is told
  created_at timestamptz not null,
  created_by text not null references people (id),
  changed_at timestamptz not null,
  off_at timestamptz,
  off_why text check (off_why in ('person', 'gone', 'failed')), -- gone: the receiver said 410; failed: a day without a call that was taken
  fails int not null default 0,                    -- in a row, over all calls
  failing_since timestamptz,
  rest_until timestamptz,                          -- after some of them, one call at a time asks whether it is back
  removed_at timestamptz,
  primary key (area_id, id),
  check ((off_at is null) = (off_why is null)),
  check ((fails = 0) = (failing_since is null))
);
create unique index webhooks_address_idx on webhooks (area_id, kind, address) where removed_at is null;

-- The secret that signs its calls, encrypted, or where it lies in a key service. For a day after a new one came, each call is signed with both
create table webhook_secrets (
  area_id text not null,
  webhook_id text not null,
  number int not null,
  source text not null check (source in ('stored', 'vault', 'aws', 'azure')),
  reference text,
  ciphertext bytea,
  key_id text,
  made_at timestamptz not null,
  good_until timestamptz,                          -- null: the one that holds
  primary key (area_id, webhook_id, number),
  foreign key (area_id, webhook_id) references webhooks (area_id, id),
  check ((source = 'stored') = (ciphertext is not null) and (source = 'stored') = (reference is null) and (ciphertext is null) = (key_id is null))
);
create unique index webhook_secrets_one_idx on webhook_secrets (area_id, webhook_id) where good_until is null;

-- The address that the start of one run named
create table run_webhooks (
  area_id text not null,
  run_id text not null,
  webhook_id text not null,
  address text not null check (length(address) between 1 and 2000),
  events jsonb not null,
  primary key (area_id, run_id),
  foreign key (area_id, run_id) references runs (area_id, id),
  foreign key (area_id, webhook_id) references webhooks (area_id, id)
);

create table webhook_calls (
  area_id text not null,
  id text not null,                                -- `webhook-id`: the same for each try
  webhook_id text not null,
  run_id text,                                     -- null: a test
  number int,                                      -- of the event in the run
  event text not null,
  created_at timestamptz not null,
  since timestamptz not null,                      -- its day of tries began then: again when somebody sends it once more
  next_at timestamptz,                             -- null when it is over
  tries int not null default 0 check (tries >= 0),
  taken_until timestamptz,                         -- a program sends it now
  -- not_needed: the address was removed, or the run is gone
  state text not null check (state in ('waits', 'sent', 'given_up', 'not_needed')),
  tried_at timestamptz,
  status int,                                      -- what the receiver answered the last time
  code text,                                       -- why nobody answered
  took_ms int,
  ended_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, webhook_id) references webhooks (area_id, id),
  check ((run_id is null) = (number is null)),
  check ((state = 'waits') = (next_at is not null) and (state = 'waits') = (ended_at is null))
);
create unique index webhook_calls_event_idx on webhook_calls (area_id, webhook_id, run_id, number) where run_id is not null;
create index webhook_calls_due_idx on webhook_calls (area_id, next_at) where state = 'waits';
create index webhook_calls_waiting_idx on webhook_calls (area_id, webhook_id, run_id, number) where state = 'waits';
create index webhook_calls_list_idx on webhook_calls (area_id, created_at desc, id desc);
create index webhook_calls_of_idx on webhook_calls (area_id, webhook_id, created_at desc, id desc);
create index webhook_calls_run_idx on webhook_calls (area_id, run_id) where run_id is not null;

grant select, insert, update, delete on run_news_areas, webhooks, webhook_secrets, run_webhooks, webhook_calls to nexgile_agents;
grant select, insert, delete on run_news_unnumbered, run_news to nexgile_agents;

do $$
declare t text;
begin
  foreach t in array array['run_news_areas', 'run_news_unnumbered', 'run_news', 'webhooks', 'webhook_secrets', 'run_webhooks', 'webhook_calls'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$p$, t);
  end loop;
end
$$;
