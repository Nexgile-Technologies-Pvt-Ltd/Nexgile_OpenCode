-- 0070_channels: people talk with the agents of an area in a chat program of the company (CHN-1, #1989).
--
-- `channels` says how each of them is, `channel_people` who of the chat program is who here, and `channel_offers` holds the links with which
-- somebody shows it. What came in stands in `channel_events` before anything is done with it, and what goes out in `channel_messages`. The
-- texts of both are encrypted, and go as soon as they are used.

create table channels (
  area_id text not null references areas (id),
  kind text not null check (kind ~ '^[a-z][a-z-]{0,30}$'),            -- teams, slack, telegram
  state text not null default 'not_tried' check (state in ('not_tried', 'works', 'login', 'away')),
  state_at timestamptz not null,
  bot text,                                                          -- the name of the bot there
  place text,                                                        -- the tenant or the workspace
  refused int not null default 0,                                    -- events without a right proof
  refused_at timestamptz,
  last_at timestamptz,                                               -- the last message of a person
  gone_at timestamptz,                                               -- since when the settings do not name it
  primary key (area_id, kind)
);

create table channel_people (
  area_id text not null,
  id text not null,
  kind text not null,
  outside_id text not null,                                          -- the number there; it stays when the name or the address changes
  name text not null,                                                -- as it is written there, to be read by people alone
  private_place text,                                                -- where the bot writes to this person alone
  person_id text references people (id),                             -- null: nobody has shown yet who it is, or the link was undone
  linked_at timestamptz,
  first_at timestamptz not null,
  last_at timestamptz not null,
  told_at timestamptz,                                               -- when they heard last why they get no answer
  primary key (area_id, id),
  unique (area_id, kind, outside_id),
  foreign key (area_id, kind) references channels (area_id, kind),
  check ((person_id is null) = (linked_at is null))
);
create index channel_people_person_idx on channel_people (person_id, area_id);
create index channel_people_last_idx on channel_people (area_id, last_at, id);

create table channel_offers (
  area_id text not null,
  id text not null,
  channel_person_id text not null,
  token_hash text not null unique,                                   -- of the link; the link itself is never kept
  made_at timestamptz not null,
  ends_at timestamptz not null,
  person_id text references people (id),                             -- who has signed in with it
  code_hash text,                                                    -- of the number that this person writes to the bot
  tries int not null default 0,
  ended_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, channel_person_id) references channel_people (area_id, id) on delete cascade,
  check ((person_id is null) = (code_hash is null))
);
create index channel_offers_open_idx on channel_offers (area_id, channel_person_id) where ended_at is null;

create table channel_events (
  area_id text not null,
  id text not null,
  number bigint generated always as identity,                        -- in the order in which they came
  kind text not null,
  key text not null,                                                 -- the number that the chat program gave it
  place text,                                                        -- one after the other in each place
  channel_person_id text,
  content bytea,
  key_id text,
  state text not null default 'waits' check (state in ('waits', 'asked', 'done')),
  tries int not null default 0,
  next_at timestamptz,
  conversation text,                                                 -- with which agent, and which answer it waits for
  turn text,
  result text,                                                       -- how it ended, as a word
  received_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, id),
  unique (area_id, kind, key),
  foreign key (area_id, kind) references channels (area_id, kind),
  foreign key (area_id, channel_person_id) references channel_people (area_id, id) on delete cascade,
  check ((content is null) = (key_id is null)),
  check ((state = 'done') = (ended_at is not null)),
  check (state = 'done' or next_at is not null)
);
create index channel_events_open_idx on channel_events (area_id, kind, place, number) where state <> 'done';
create index channel_events_due_idx on channel_events (area_id, next_at) where state <> 'done';
create index channel_events_ended_idx on channel_events (area_id, ended_at) where state = 'done';
create index channel_events_person_idx on channel_events (area_id, channel_person_id);

create table channel_talks (
  area_id text not null,
  kind text not null,
  place text not null,
  channel_person_id text not null,
  agent text not null,
  conversation text not null,
  last_at timestamptz not null,
  primary key (area_id, kind, place, channel_person_id),
  foreign key (area_id, channel_person_id) references channel_people (area_id, id) on delete cascade
);
create index channel_talks_person_idx on channel_talks (area_id, channel_person_id);

create table channel_messages (
  area_id text not null,
  id text not null,
  number bigint generated always as identity,                        -- in this order in each place
  kind text not null,
  place text not null,
  key text not null,                                                 -- what it is for: the same is written down once
  channel_person_id text,                                            -- whom it is for; who has no role any more gets nothing
  needs_role boolean not null default false,
  content bytea,
  key_id text,
  state text not null default 'waits' check (state in ('waits', 'sending', 'sent', 'ended')),
  tries int not null default 0,
  next_at timestamptz,
  outside_id text,                                                   -- its number there, to change it later
  changes text,                                                      -- the message of this table that gets this text in place of its own
  result text,                                                       -- why it was not sent, as a word
  created_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, id),
  unique (area_id, key),
  foreign key (area_id, kind) references channels (area_id, kind),
  foreign key (area_id, channel_person_id) references channel_people (area_id, id) on delete cascade,
  foreign key (area_id, changes) references channel_messages (area_id, id) on delete cascade,
  check ((content is null) = (key_id is null)),
  check ((state in ('sent', 'ended')) = (ended_at is not null)),
  check (state in ('sent', 'ended') or next_at is not null)
);
create index channel_messages_open_idx on channel_messages (area_id, kind, place, number) where state in ('waits', 'sending');
create index channel_messages_ended_idx on channel_messages (area_id, ended_at) where state in ('sent', 'ended');
create index channel_messages_person_idx on channel_messages (area_id, channel_person_id);
create index channel_messages_changes_idx on channel_messages (area_id, changes) where changes is not null;

grant select, insert, update on channels to nexgile_agents;
grant select, insert, update, delete on channel_people, channel_offers, channel_events, channel_talks, channel_messages to nexgile_agents;

alter table channels enable row level security;
alter table channels force row level security;
create policy one_area on channels
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table channel_people enable row level security;
alter table channel_people force row level security;
create policy one_area on channel_people
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table channel_offers enable row level security;
alter table channel_offers force row level security;
create policy one_area on channel_offers
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table channel_events enable row level security;
alter table channel_events force row level security;
create policy one_area on channel_events
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table channel_talks enable row level security;
alter table channel_talks force row level security;
create policy one_area on channel_talks
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table channel_messages enable row level security;
alter table channel_messages force row level security;
create policy one_area on channel_messages
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
