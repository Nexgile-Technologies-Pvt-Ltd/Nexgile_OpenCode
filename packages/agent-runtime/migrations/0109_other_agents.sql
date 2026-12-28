-- 0109_other_agents: the tasks that agents of other platforms have taken from our runs (OPN-3, #2059). A run finds its task again after days and
-- after a restart, and nothing is asked for twice. What was said stands in the record of the run, and never here.

create table a2a_talks (
  area_id text not null,
  id text not null,
  connection text not null,
  skill text not null,
  agent text not null,                             -- the name on the card of the other agent
  run_id text not null,
  work text not null,                              -- what waits for it: the request of a read, or the number of an attempt
  is_write boolean not null,
  state text not null check (state in ('sending', 'at_work', 'asks', 'over')),
  turn int not null default 1 check (turn > 0),    -- how many texts of ours have gone out in it
  message_id text not null,                        -- the number of the last one, by which the other agent can find its task
  task_id text,                                    -- what the other agent calls the task
  context_id text,
  address json not null,                           -- where the task lies: address, binding, version, tenant
  call_back_digest text,                           -- of the word with which the other agent may say that the task has gone on
  is_given_up boolean not null default false,      -- it took longer than the connection waits
  begun_at timestamptz not null,
  changed_at timestamptz not null,
  ends_at timestamptz not null,                    -- after this the task is given up
  look_at timestamptz,                             -- when somebody asks how it stands. Null: nobody needs to
  looks int not null default 0,                    -- since the last change
  silences int not null default 0,                 -- of these, the last ones to which nobody answered
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create unique index a2a_talks_work_idx on a2a_talks (area_id, work);
create index a2a_talks_run_idx on a2a_talks (area_id, run_id);
create index a2a_talks_look_idx on a2a_talks (look_at) where look_at is not null;

-- The requests that wait until a task goes on. More than one: two of them can have asked for the same action.
create table a2a_waits (
  area_id text not null,
  id text not null,                                -- the name of the signal that the run gets
  talk_id text not null,
  turn int not null,
  run_id text not null,
  request_key text not null,
  told_at timestamptz,                             -- the signal is on its way. Then the row goes
  primary key (area_id, id),
  foreign key (area_id, talk_id) references a2a_talks (area_id, id) on delete cascade,
  foreign key (area_id, run_id) references runs (area_id, id)
);
create unique index a2a_waits_request_idx on a2a_waits (area_id, talk_id, run_id, request_key);
create index a2a_waits_run_idx on a2a_waits (area_id, run_id);

-- For the limit of texts a minute, over all copies of the program. A row is gone after that minute.
create table a2a_texts (
  area_id text not null references areas (id),
  connection text not null,
  id bigint generated always as identity,
  sent_at timestamptz not null,
  primary key (area_id, connection, id)
);

-- The other agent works on this action. Until its task goes on, nobody looks for what it did.
alter table action_attempts add column waits_for text;

-- a file that came with the answer of a system
alter table files drop constraint files_given_as_check;
alter table files add constraint files_given_as_check check (given_as in ('person', 'api', 'event', 'connection'));

grant select, insert, update, delete on a2a_talks, a2a_waits, a2a_texts to nexgile_agents;

alter table a2a_talks enable row level security;
alter table a2a_talks force row level security;
create policy one_area on a2a_talks
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table a2a_waits enable row level security;
alter table a2a_waits force row level security;
create policy one_area on a2a_waits
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table a2a_texts enable row level security;
alter table a2a_texts force row level security;
create policy one_area on a2a_texts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
