-- 0031_workers: action workers (ADK-4, #1418): programs of the customer that run own functions and ask for work.
-- docs/agents/worker-protocol.md is what they say, and docs/agents/workers.md what people do with them.

-- A key for a worker can do nothing else: it names one connection, and the functions of it that its worker may offer.
alter table access_keys drop constraint access_keys_role_check;
alter table access_keys add constraint access_keys_role_check check (role in ('builder', 'approver', 'operator', 'auditor', 'administrator', 'worker'));
alter table access_keys add column worker jsonb;   -- { "connection": "prices", "functions": ["computeTax"] }
alter table access_keys add constraint access_keys_worker_check check ((role = 'worker') = (worker is not null));

-- The workers that were here not long ago, and what they offer.
create table workers (
  area_id text not null,
  access_key text not null,
  name text not null check (length(name) between 1 and 100),
  connection text not null,
  functions jsonb not null,                        -- [{ "name", "version", "kind", "input"?, "output"? }]
  first_at timestamptz not null,
  seen_at timestamptz not null,                    -- it asked for work, or said that a function runs
  primary key (area_id, access_key, name),
  foreign key (area_id, access_key) references access_keys (area_id, id) on delete cascade
);
create index workers_connection_idx on workers (area_id, connection, seen_at);

-- What runs ask of workers. A row goes an hour after its end.
create table worker_calls (
  area_id text not null,
  id text not null,
  run_id text not null,
  question text not null,                          -- which call it is: for a step of a run its key, for an action the number of its attempt
  step text not null,                              -- for the log of the worker
  connection text not null,                        -- of the area
  function text not null,
  version text not null,
  kind text not null check (kind in ('read', 'action')),
  -- `wanted`: a run waits until a worker is there that can take this; `invited`: one is there, and the run may ask. The others are calls.
  state text not null check (state in ('wanted', 'invited', 'waiting', 'given', 'begun', 'done', 'failed', 'unknown', 'canceled')),
  ends_with_run boolean not null,                  -- when the run is over, nobody wants it any more
  input bytea not null,                            -- encrypted, as the output: it can hold what the record hides
  input_key text not null,
  output_schema jsonb,
  repeat_key text,                                 -- the key against repeats, for the function
  timeout_ms int check (timeout_ms > 0),           -- from the moment when the function begins
  begin_by timestamptz,                            -- later than this it does not begin any more. Null: it waits as long as its run
  asked_at timestamptz not null,                   -- when the run began to wait: what found no worker, and is asked again, keeps its time
  invite_from timestamptz,                         -- `wanted`: not before this. A run that asked in vain waits a little longer each time
  ticket text,                                     -- of the last time that it was given to a worker. It holds the id of the call
  access_key text,
  worker text,
  times int not null default 0,                    -- how often a worker began with it
  given_at timestamptz,
  begun_at timestamptz,
  heard_at timestamptz,                            -- the last sign of the worker
  ended_at timestamptz,
  output bytea,
  output_key text,
  error jsonb,                                     -- { "code", "message", "again", "nothingHappened" }
  is_answered boolean not null default false,      -- the worker itself gave the end
  signal_due boolean not null default false,       -- a run waits for the end of this in the engine, and has not heard of it
  trouble_at timestamptz,                          -- the operators were told that nobody takes it
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade,
  check (state not in ('waiting', 'given', 'begun') or (repeat_key is not null and timeout_ms is not null)),
  check ((state in ('wanted', 'waiting', 'given', 'begun')) = (ended_at is null)),
  check (state not in ('given', 'begun') or (ticket is not null and access_key is not null and worker is not null and given_at is not null and heard_at is not null))
);
-- Whoever asks a second time, also after a restart, gets the same call. A read that failed may be asked for again, and an action never:
-- the ledger makes a new attempt when it is certain that nothing happened.
create unique index worker_calls_question_idx on worker_calls (area_id, run_id, question) where state in ('wanted', 'waiting', 'given', 'begun', 'done') or (kind = 'action' and state in ('failed', 'unknown', 'canceled'));
create index worker_calls_run_idx on worker_calls (area_id, run_id, step);
create index worker_calls_open_idx on worker_calls (area_id, connection, state, asked_at) where ended_at is null;
create index worker_calls_signal_idx on worker_calls (ended_at) where signal_due and ended_at is not null;
create index worker_calls_ended_idx on worker_calls (ended_at) where ended_at is not null;

grant select, insert, update, delete on workers, worker_calls to nexgile_agents;

alter table workers enable row level security;
alter table workers force row level security;
create policy one_area on workers
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table worker_calls enable row level security;
alter table worker_calls force row level security;
create policy one_area on worker_calls
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
