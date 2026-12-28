-- 0077_conversations: people talk with an agent (#1983).
--
-- A conversation is one case, and each message of the person is one run of it. What was said stands here alone, encrypted with the key of the
-- case: the runs, their steps and their records name the turn, and hold the digest of these bytes.

-- The agents of the active releases that people can talk with. A new release brings its own ones, in the same transaction.
create table chat_agents (
  area_id text not null references areas (id),
  package text not null,
  agent text not null,
  title text not null,
  description text,
  open_to text[] not null,                         -- the roles whose people may talk with it
  primary key (area_id, package, agent)
);

-- A turn is no start that a workflow names, so it has no row in `triggers`.
alter table starts alter column trigger_id drop not null;

create table conversations (
  area_id text not null references areas (id),
  id text not null,
  person_id text not null references people (id),
  package text not null,
  agent text not null,
  case_id text not null,
  first_run_id text not null,                      -- holds the budget of the whole conversation
  release_id text not null,                        -- answers the next message, as long as it may
  release_since timestamptz not null,              -- since when it does
  title bytea,                                     -- encrypted with the key of the case; null: its data is deleted
  title_by text not null check (title_by in ('program', 'person')),
  state text not null check (state in ('open', 'ended', 'deleting')), -- deleting: nobody sees it any more, and an action of it is not over
  turns int not null default 0 check (turns >= 0),
  begin_key text,                                  -- digest of the name that the person's program gave to the beginning
  created_at timestamptz not null,
  last_at timestamptz not null,                    -- of the last message, of either side
  keep_ms bigint not null check (keep_ms > 0),
  until timestamptz not null,                      -- it is deleted then
  ended_at timestamptz,
  primary key (area_id, id),
  unique (area_id, case_id),
  foreign key (area_id, case_id) references cases (area_id, id),
  foreign key (area_id, first_run_id) references runs (area_id, id),
  foreign key (area_id, release_id) references releases (area_id, id)
);
create index conversations_person_idx on conversations (area_id, person_id, last_at desc, id desc) where state <> 'deleting';
create index conversations_area_idx on conversations (area_id, last_at desc, id desc) where state <> 'deleting';
create index conversations_until_idx on conversations (area_id, until);
create unique index conversations_begin_idx on conversations (area_id, person_id, begin_key) where begin_key is not null;

-- A message of the person, and what the agent answered to it.
create table conversation_turns (
  area_id text not null,
  conversation_id text not null,
  number int not null check (number > 0),
  run_id text not null,
  key text not null,                               -- digest of the name that the person's program gave to the message
  body text not null,                              -- digest of the message: the same name with another one is refused
  said bytea not null,                             -- encrypted with the key of the case
  said_at timestamptz not null,
  answered bytea,                                  -- the same; null: there is no answer yet, or the run ended without one
  answered_at timestamptz,
  tokens bigint not null default 0 check (tokens >= 0), -- of the models
  is_newer boolean not null default false,         -- from this turn on, another release answers
  primary key (area_id, conversation_id, number),
  unique (area_id, conversation_id, key),
  unique (area_id, run_id),
  foreign key (area_id, conversation_id) references conversations (area_id, id) on delete cascade,
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((answered is null) = (answered_at is null))
);

grant select, insert, update, delete on chat_agents, conversations, conversation_turns to nexgile_agents;

do $$
declare
  t text;
begin
  foreach t in array array['chat_agents', 'conversations', 'conversation_turns'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$p$, t);
  end loop;
end
$$;
