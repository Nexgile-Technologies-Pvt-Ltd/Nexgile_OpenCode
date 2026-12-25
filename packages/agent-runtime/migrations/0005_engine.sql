-- 0005_engine: what the durable engine keeps beside the tables of its library (RTM-2, #1368).
-- docs/agents/engine.md says what is in each table and how long its rows stay.
--
-- The schema is one of its own, because these tables belong to the engine and not to an area: the engine knows a run by its
-- id alone, and the program reads them only through src/engine. The library makes its own tables in the schema
-- `agent_engine_dbos` (`migrateEngine` in src/engine).

create schema agent_engine;
grant usage on schema agent_engine to nexgile_agents;

-- The processes that run programs. `beat` counts up while one lives.
create table agent_engine.workers (
  worker_id text primary key,
  code_version text not null,
  programs text[] not null,
  beat bigint not null default 0,
  started_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);

-- Steps that are at work or that ended. The result of a step is with the library.
create table agent_engine.steps (
  run_id text not null,
  step_key text not null,
  attempt integer not null,
  failures integer not null default 0,
  worker_id text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  -- false while it is at work or waits for another attempt
  done boolean not null default false,
  error text,
  late_result_at timestamptz,
  primary key (run_id, step_key)
);

-- What runs wait for, and how each wait ended. A wait without a name is a sleep.
create table agent_engine.waits (
  run_id text not null,
  wait_key text not null,
  signal_name text,
  until timestamptz,
  opened_at timestamptz not null default now(),
  outcome text check (outcome in ('signal', 'deadline')),
  signal_id text,
  decided_at timestamptz,
  primary key (run_id, wait_key),
  check ((outcome is not distinct from 'signal') = (signal_id is not null)),
  check ((outcome is null) = (decided_at is null))
);
create index waits_open on agent_engine.waits (run_id) where outcome is null;

-- What was said to a run. `value` is JSON as text: jsonb cannot hold a null byte.
create table agent_engine.signals (
  run_id text not null,
  signal_id text not null,
  seq bigint generated always as identity,
  name text not null,
  value text not null,
  arrived_at timestamptz not null default now(),
  taken_by text,
  primary key (run_id, signal_id)
);
create index signals_open on agent_engine.signals (run_id, name, seq) where taken_by is null;

-- Why a run was canceled: the first reason stays.
create table agent_engine.cancels (
  run_id text primary key,
  reason text not null,
  asked_at timestamptz not null default now()
);

-- A failed step that a person let run again. The library's records from `first_record` to `last_record` do not count any
-- more, except those of other branches.
create table agent_engine.retries (
  run_id text not null,
  step_key text not null,
  first_record integer not null,
  last_record integer not null,
  asked_by text not null,
  reason text not null,
  asked_at timestamptz not null default now(),
  primary key (run_id, step_key, first_record)
);

grant select, insert, update, delete on all tables in schema agent_engine to nexgile_agents;
