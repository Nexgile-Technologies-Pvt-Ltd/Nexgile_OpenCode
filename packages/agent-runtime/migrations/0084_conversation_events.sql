-- 0084_conversation_events: an answer is read while it is written (#1984).
--
-- What a window shows of an answer that is on its way comes from here, whichever program writes it and whichever one the browser is connected
-- to. The rows are for these minutes alone: when the answer is there it stands in its turn, and they go.

alter table conversations
  add column events int not null default 0,        -- the number of the last event of this conversation
  add column events_gone int not null default 0;   -- up to this number some of them are deleted

alter table conversation_turns
  add column writer text,                          -- the last one that began to write the answer; whoever was thought dead writes nothing more
  add column stopped_at timestamptz,               -- the person wanted no more of the answer
  add column shown bytea,                          -- of an answer that did not come to its end: what the person has read. Encrypted like it
  add column over_at timestamptz;                  -- since when the run is over; null for one from before this migration

create table conversation_events (
  area_id text not null,
  conversation_id text not null,
  number int not null check (number > 0),          -- 1, 2, 3 … in the whole conversation
  turn int not null,
  type text not null check (type in ('turn.began', 'text', 'source', 'tool.began', 'tool.ended', 'approval', 'turn.ended', 'turn.failed')),
  key text,                                        -- the same thing again, after a restart of the program, stands here once
  facts jsonb not null default '{}',               -- what other tables say in clear too, such as the name of a tool
  body bytea,                                      -- words of the answer, encrypted with the key of the case
  at timestamptz not null,
  primary key (area_id, conversation_id, number),
  foreign key (area_id, conversation_id, turn) references conversation_turns (area_id, conversation_id, number) on delete cascade
);
create unique index conversation_events_key_idx on conversation_events (area_id, conversation_id, turn, key) where key is not null;
create index conversation_events_at_idx on conversation_events (area_id, at);

grant select, insert, delete on conversation_events to nexgile_agents;

alter table conversation_events enable row level security;
alter table conversation_events force row level security;
create policy one_area on conversation_events
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
