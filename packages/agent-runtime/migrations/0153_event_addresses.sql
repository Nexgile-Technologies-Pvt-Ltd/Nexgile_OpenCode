-- 0153_event_addresses: addresses for events of any system (FLW-2, #2063). docs/agents/event-addresses.md
--
-- What an area says about an address stands in its settings (`eventAddresses.<name>`) and in `triggers.by_area`, because the door looks there. Here are
-- the secrets, which stand in no setting, and what arrived. Only new tables: whoever has the switch `event_addresses` off, and a program of the version
-- before, sees nothing of them.

-- With what the other system signs. It is encrypted with a key of the settings. The one before holds until `good_until`
create table event_secrets (
  area_id text not null,
  trigger_id text not null,
  number int not null check (number > 0),
  made_here boolean not null,                      -- false: the other system made it, and somebody entered it
  ciphertext bytea not null,
  key_id text not null,
  made_at timestamptz not null,
  made_by text not null,                           -- a person, or `key:<id>` of an access key
  good_until timestamptz,                          -- null: the one that holds
  primary key (area_id, trigger_id, number),
  foreign key (area_id, trigger_id) references triggers (area_id, id)
);
create unique index event_secrets_one_idx on event_secrets (area_id, trigger_id) where good_until is null;

-- A message as it came, without what shows who sent it. It has a key of its own, and that one is encrypted with a key of the settings
create table event_messages (
  area_id text not null,
  id text not null,
  trigger_id text not null,
  at timestamptz not null,
  size int not null check (size >= 0),             -- in bytes, as it came
  body bytea not null,                             -- compressed, then encrypted
  ciphertext bytea not null,                       -- the key of `body`
  key_id text not null,
  primary key (area_id, id),
  foreign key (area_id, trigger_id) references triggers (area_id, id)
);
create index event_messages_at_idx on event_messages (area_id, trigger_id, at);
create index event_messages_key_idx on event_messages (area_id, key_id, id);

-- One line for each event, and for each time that somebody had it read once more. No value of a message is here: only the name of what happened and the
-- id that the other system gave it, and those only when the rules of the area hide nothing in them
create table event_arrivals (
  area_id text not null,
  id text not null,
  trigger_id text not null,
  at timestamptz not null,
  message_id text,                                 -- null: it was not kept, or its time is over
  part int not null default 1 check (part > 0),    -- a system may send several events in one message
  event text check (length(event) between 1 and 200),
  event_id text check (length(event_id) between 1 and 255),
  -- `again`: the same event was here before. `joined`: another event, and the case has a run already. `hello`: a question of the system, or news about the address
  outcome text not null check (outcome in ('started', 'again', 'joined', 'not_wanted', 'hello', 'refused', 'not_proven', 'too_many')),
  why text check (length(why) between 1 and 60),   -- a word, such as the reason of a refusal
  place text check (length(place) between 1 and 500), -- where in the message: `body.customer.id`
  field text check (length(field) between 1 and 200), -- which value of the run
  status int not null check (status between 200 and 599), -- what the other system was answered
  times int not null default 1 check (times > 0),  -- of `not_proven` and `too_many`: so many in this minute
  secret int,                                      -- `event_secrets.number` of the one that was right
  run_id text,
  again_of text,                                   -- somebody had this line read once more
  by text,                                         -- who that was, or who sent an example. Null: the other system
  is_example boolean not null default false,
  primary key (area_id, id),
  foreign key (area_id, trigger_id) references triggers (area_id, id),
  foreign key (area_id, message_id) references event_messages (area_id, id) on delete set null (message_id),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((run_id is not null) = (outcome in ('started', 'again', 'joined')))
);
create index event_arrivals_list_idx on event_arrivals (area_id, trigger_id, at desc, id desc);
create index event_arrivals_outcome_idx on event_arrivals (area_id, trigger_id, outcome, at desc, id desc);
create index event_arrivals_run_idx on event_arrivals (area_id, run_id) where run_id is not null;
create index event_arrivals_message_idx on event_arrivals (area_id, message_id) where message_id is not null;
create index event_arrivals_at_idx on event_arrivals (area_id, at);

grant select, insert, update, delete on event_secrets, event_messages, event_arrivals to nexgile_agents;

do $$
declare t text;
begin
  foreach t in array array['event_secrets', 'event_messages', 'event_arrivals'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$p$, t);
  end loop;
end
$$;
