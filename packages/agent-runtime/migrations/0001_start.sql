-- 0001_start: the Runtime's own database (RTM-1, #1367). It stands at the customer, apart from platform-api's.
-- docs/agents/database.md says for each table who writes it and how long its rows stay.
--
-- Conventions, which src/store/__tests__/schema.integration.ts checks:
-- * A table of an area has `area_id`, its keys begin with it, and row-level security shows only the rows of the area in
--   the setting `agent_runtime.area_id`. `*` shows all of them, for src/store/admin.ts alone. A query that forgets the
--   area sees nothing. A foreign key holds the area too, so that no row can point into another area.
-- * The tables of the whole Runtime are `areas`, `people`, `sign_ins` and `program_versions`.
-- * Ids are text that the program makes (UUIDs of version 7). Times come from the program, so that a test can move them.
-- * A value (input, output, answer) is `<name> jsonb`, or, when it is over 64 KB or jsonb cannot hold it, `<name>_digest`
--   and `<name>_size`, and its bytes lie in the object store (src/store/values.ts).
-- * Nobody owns a right by default: every table grants the program what it needs, below.

-- The program's role. Roles belong to the whole server: two databases may be made at the same moment. An installation may
-- make it before, with a password, or let the program's login be a member of it.
do $$ begin
  if not exists (select from pg_roles where rolname = 'nexgile_agents') then create role nexgile_agents nologin; end if;
exception when duplicate_object or unique_violation then null;
end $$;

-- The program works in transactions `as nexgile_agents`; who migrates may do so too (needed when that is no superuser).
do $$ begin
  if not (select rolsuper from pg_roles where rolname = current_user) and not pg_has_role(current_user, 'nexgile_agents', 'set') then
    execute format('grant nexgile_agents to %I', current_user);
  end if;
end $$;

revoke create on schema public from public;
grant usage on schema public to nexgile_agents;
grant select on schema_migrations to nexgile_agents;

-- Which version of the program brought which migration: "this database needs version x" has to name a version.
create table program_versions (
  migration int primary key,
  version text not null,
  at timestamptz not null default now()
);

-- A part of the company with its own agents, limits, people and connections, such as Finance.
create table areas (
  id text primary key check (id ~ '^[a-z][a-z0-9-]{0,62}$'),
  name text not null check (length(name) between 1 and 200),
  time_zone text not null default 'UTC',          -- the windows of limits and the schedules follow it
  settings jsonb not null default '{}',
  created_at timestamptz not null,
  closed_at timestamptz,                           -- nothing new starts; the record stays
  event_count int not null default 0,              -- the last number and digest of area_events
  event_digest text
);

-- ---------------------------------------------------------------------------------------------------------------------
-- People (RTM-9)

create table people (
  id text primary key,
  issuer text not null,                            -- the sign-in service
  subject text not null,                           -- the person's id there, which never changes; an email address does
  email text,
  name text not null default '',
  created_at timestamptz not null,
  last_seen_at timestamptz,
  deactivated_at timestamptz,
  unique (issuer, subject)
);
create index people_email_idx on people (lower(email));

-- A session of a signed-in person. The token itself is only in the person's cookie.
create table sign_ins (
  id text primary key,
  person_id text not null references people (id) on delete cascade,
  token_hash text not null unique,
  groups text[] not null default '{}',             -- as the sign-in service named them at `checked_at`
  refresh_token bytea,                             -- encrypted; to ask for the groups again
  started_at timestamptz not null,
  checked_at timestamptz not null,
  last_seen_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > started_at),
  ended_at timestamptz
);
create index sign_ins_person_idx on sign_ins (person_id);
create index sign_ins_ends_at_idx on sign_ins (ends_at);

-- Who may do what in an area. `group`: the settings give the role to a group of the sign-in service. `hand`: an administrator did.
create table area_roles (
  area_id text not null references areas (id),
  person_id text not null references people (id) on delete cascade,
  role text not null check (role in ('builder', 'approver', 'operator', 'auditor', 'administrator')),
  source text not null check (source in ('group', 'hand')),
  given_by text,
  given_at timestamptz not null,
  primary key (area_id, person_id, role, source)
);
create index area_roles_person_idx on area_roles (person_id);
create index area_roles_role_idx on area_roles (area_id, role);

-- Keys for programs. The key is shown once; here is only its hash.
create table access_keys (
  area_id text not null references areas (id),
  id text not null,
  name text not null check (length(name) between 1 and 200),
  key_hash text not null unique,
  key_start text not null,                         -- the first characters, to know a key again in a list
  role text not null check (role in ('builder', 'approver', 'operator', 'auditor', 'administrator')),
  created_by text not null,
  created_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > created_at and ends_at <= created_at + interval '366 days'),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by text,
  primary key (area_id, id)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Releases (RTM-6)

create table releases (
  area_id text not null references areas (id),
  id text not null,
  package text not null,
  version text not null,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  format text not null,                            -- such as nexgile.agents/v1
  signer text not null,                            -- the name of the trusted key
  signed_at timestamptz not null,
  statement jsonb not null,                        -- what was signed
  archive_digest text not null check (archive_digest ~ '^[0-9a-f]{64}$'),
  archive_size bigint not null check (archive_size >= 0),
  needs_connections text[] not null default '{}',
  state text not null default 'installed' check (state in ('installed', 'retired', 'revoked')),
  state_reason text,
  installed_by text not null,
  installed_at timestamptz not null,
  primary key (area_id, id),
  unique (area_id, package, version)               -- the same version with another digest is refused
);
create index releases_list_idx on releases (area_id, installed_at desc, id desc);

create table active_releases (
  area_id text not null references areas (id),
  package text not null,
  release_id text not null,
  activated_by text not null,
  activated_at timestamptz not null,
  reason text not null,
  primary key (area_id, package),
  foreign key (area_id, release_id) references releases (area_id, id)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Connections and secrets (GTW-7)

create table connections (
  area_id text not null references areas (id),
  name text not null check (name ~ '^[a-z][a-z0-9-]{0,62}$'),
  kind text not null,                              -- openapi, mcp, sql, sharepoint, servicenow, model
  settings jsonb not null default '{}',            -- the address and what else is no secret
  secret text,                                     -- a name in `secrets`
  paused_at timestamptz,
  changed_by text not null,
  changed_at timestamptz not null,
  primary key (area_id, name)
);

create table secrets (
  area_id text not null references areas (id),
  name text not null check (name ~ '^[a-z][a-z0-9-]{0,62}$'),
  source text not null check (source in ('stored', 'file', 'environment', 'vault', 'aws', 'azure')),
  reference text,                                  -- where to find it: a path, a variable, an address of a key service
  ciphertext bytea,                                -- only for `stored`
  key_id text,                                     -- the key it is encrypted with, which is never in this database
  version int not null default 1,
  changed_by text not null,
  changed_at timestamptz not null,
  primary key (area_id, name),
  check ((source = 'stored') = (ciphertext is not null and key_id is not null)),
  check ((source <> 'stored') = (reference is not null))
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Starts, cases and runs (RTM-3, RTM-7)

create table triggers (
  area_id text not null references areas (id),
  id text not null,
  package text not null,
  workflow text not null,
  kind text not null check (kind in ('schedule', 'event')),
  settings jsonb not null default '{}',            -- the times and the zone, the limits, "never late"
  secret text,                                     -- a name in `secrets`, for the signature of events
  next_at timestamptz,                             -- schedules: who takes the row moves it, so that it starts once
  last_at timestamptz,
  paused_at timestamptz,
  created_at timestamptz not null,
  primary key (area_id, id)
);
create index triggers_next_at_idx on triggers (next_at) where next_at is not null and paused_at is null;

-- One piece of business work. A key starts one run in a workflow until `key_until`.
create table cases (
  area_id text not null references areas (id),
  id text not null,
  package text not null,
  workflow text not null,
  key text not null check (length(key) between 1 and 500),
  run_id text not null,                            -- the newest run
  key_until timestamptz not null,
  data_key bytea,                                  -- encrypts the personal data of the record (RTM-8); itself encrypted
  data_key_destroyed_at timestamptz,
  created_at timestamptz not null,
  primary key (area_id, id),
  unique (area_id, package, workflow, key),
  check (data_key is null or data_key_destroyed_at is null)
);

create table runs (
  area_id text not null references areas (id),
  id text not null unique,                         -- also the engine's id
  case_id text not null,
  release_id text not null,                        -- a run stays on the release it started with
  package text not null,
  workflow text not null,
  parent_run_id text,                              -- a workflow that a workflow started
  state text not null check (state in ('queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue')),
  started_by_kind text not null check (started_by_kind in ('person', 'api', 'schedule', 'event', 'workflow')),
  started_by text not null,                        -- the id of the person, key, trigger or run
  is_test boolean not null default false,
  input jsonb, input_digest text, input_size bigint,
  output jsonb, output_digest text, output_size bigint,
  error jsonb,                                     -- { code, message, step }
  cost_usd numeric(18, 6) not null default 0 check (cost_usd >= 0), -- of the models
  created_at timestamptz not null,
  started_at timestamptz,
  deadline_at timestamptz,
  ended_at timestamptz,
  event_count int not null default 0,              -- the last number and digest of run_events
  event_digest text,
  primary key (area_id, id),
  foreign key (area_id, case_id) references cases (area_id, id),
  foreign key (area_id, release_id) references releases (area_id, id),
  foreign key (area_id, parent_run_id) references runs (area_id, id),
  check ((ended_at is not null) = (state in ('done', 'failed', 'canceled', 'overdue')))
);
create index runs_list_idx on runs (area_id, created_at desc, id desc);
create index runs_workflow_idx on runs (area_id, package, workflow, created_at desc, id desc);
create index runs_open_idx on runs (area_id, release_id) where ended_at is null;
create index runs_case_idx on runs (area_id, case_id);
create index runs_deadline_idx on runs (deadline_at) where ended_at is null and deadline_at is not null;

create table run_steps (
  area_id text not null,
  run_id text not null,
  key text not null,                               -- the step's id, with the item of `each` and the round of `repeat`
  attempt int not null default 1 check (attempt >= 1),
  step text not null,                              -- the step's id in the workflow
  kind text not null,
  state text not null check (state in ('running', 'waiting', 'done', 'failed', 'skipped', 'canceled')),
  input jsonb, input_digest text, input_size bigint,
  output jsonb, output_digest text, output_size bigint,
  error jsonb,
  cost_usd numeric(18, 6) not null default 0 check (cost_usd >= 0),
  started_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, run_id, key, attempt),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((ended_at is not null) = (state in ('done', 'failed', 'skipped', 'canceled')))
);

create table trigger_events (
  area_id text not null,
  id text not null,
  trigger_id text not null,
  key text not null check (length(key) between 1 and 500), -- the sender's id of the event, or the digest of its body
  state text not null default 'kept' check (state in ('kept', 'waiting', 'started', 'refused')),
  body jsonb, body_digest text, body_size bigint,
  run_id text,
  error jsonb,
  received_at timestamptz not null,
  handled_at timestamptz,
  primary key (area_id, id),
  unique (area_id, trigger_id, key),
  foreign key (area_id, trigger_id) references triggers (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index trigger_events_open_idx on trigger_events (area_id, received_at) where state in ('kept', 'waiting');

-- ---------------------------------------------------------------------------------------------------------------------
-- The record (RTM-8): what happened in a run, and what people changed in an area. The program can only add rows.

create table run_events (
  area_id text not null,
  run_id text not null,
  number int not null check (number >= 1),         -- without a gap within the run
  key text not null,                               -- names the event in the run: a step that is done again tells it once
  at timestamptz not null,
  type text not null,
  v int not null check (v >= 1),
  actor_kind text not null check (actor_kind in ('person', 'agent', 'workflow', 'schedule', 'system')),
  actor_id text,
  release_digest text not null,
  details jsonb, details_digest text, details_size bigint,
  private bytea,                                   -- personal data, encrypted with the case's `data_key`
  previous_digest text,                            -- of the event before it in this run
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  primary key (area_id, run_id, number),
  unique (area_id, run_id, key),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((number = 1) = (previous_digest is null))
);
create index run_events_at_idx on run_events (area_id, at);
create index run_events_type_idx on run_events (area_id, type, at);

create table area_events (
  area_id text not null references areas (id),
  number int not null check (number >= 1),         -- without a gap within the area
  at timestamptz not null,
  type text not null,                              -- release.activated, role.given, key.created, stop.set, …
  v int not null check (v >= 1),
  actor_kind text not null check (actor_kind in ('person', 'access_key', 'system')),
  actor_id text,
  details jsonb not null default '{}',
  previous_digest text,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  primary key (area_id, number),
  check ((number = 1) = (previous_digest is null))
);

-- ---------------------------------------------------------------------------------------------------------------------
-- The ledger (GTW-3)

create table action_attempts (
  area_id text not null,
  id text not null,
  run_id text not null,
  request_key text not null,                       -- names the call in the run: its step and its number
  action text not null,
  key text not null check (length(key) between 1 and 1000), -- of the action's key fields
  input jsonb, input_digest text not null, input_size bigint, -- the digest is always there: the same key with another input is refused
  effect text not null check (effect in ('reversible', 'compensated', 'final')),
  agent text,
  connection text,
  state text not null default 'claimed' check (state in ('claimed', 'sent', 'done', 'failed', 'unknown')),
  sends int not null default 0 check (sends >= 0),
  receipt text,
  output jsonb, output_digest text, output_size bigint,
  error jsonb,
  proof jsonb,                                     -- how `done` or `failed` is known: what a check read, or what a person saw, and where
  settled_by text check (settled_by in ('answer', 'check', 'person')),
  is_repeatable boolean not null default false,    -- the system gets the key, so the same call may be sent again
  late_ms int not null default 300000 check (late_ms >= 0), -- how long after a call its answer may still come
  claimed_at timestamptz not null,
  sent_at timestamptz,                             -- the first call
  answer_by timestamptz,                           -- until then the caller may still get the answer of the last call
  looks int not null default 0 check (looks >= 0), -- at the business system, in this state
  looked_at timestamptz,
  look_at timestamptz,                             -- the next look
  ended_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  check (state in ('claimed', 'failed') or sent_at is not null),
  check ((ended_at is not null) = (state in ('done', 'failed')))
);
-- One attempt for a key. A proven failure did nothing, so the key is free again.
create unique index action_attempts_key_idx on action_attempts (area_id, action, key) where state <> 'failed';
create index action_attempts_run_idx on action_attempts (area_id, run_id);
create index action_attempts_open_idx on action_attempts (area_id, state, claimed_at) where state in ('claimed', 'sent', 'unknown');
create index action_attempts_look_idx on action_attempts (look_at) where look_at is not null;

create table limit_counters (
  area_id text not null references areas (id),
  id text not null,
  limit_id text not null,                          -- the limit in the package
  subject text not null default '',                -- whom it counts for, when the limit is for each agent or person
  "window" text not null,                          -- hour:2026-12-25T05:00Z, day:2026-12-25, week:…, month:…, case:<id>
  currency text not null default '' check (currency ~ '^([A-Z]{3})?$'), -- empty: the limit counts actions
  reserved numeric(24, 6) not null default 0 check (reserved >= 0),
  spent numeric(24, 6) not null default 0 check (spent >= 0),
  window_ends_at timestamptz,
  -- The ledger makes the id from the limit and the window. No second unique key beside it: two inserts at the same moment
  -- would then wait for each other (a deadlock), or fail on the key that `on conflict` does not name.
  primary key (area_id, id)
);

create table limit_reservations (
  area_id text not null,
  attempt_id text not null,
  counter_id text not null,
  amount numeric(24, 6) not null check (amount >= 0),
  state text not null default 'reserved' check (state in ('reserved', 'spent', 'released')),
  reserved_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, attempt_id, counter_id),
  foreign key (area_id, attempt_id) references action_attempts (area_id, id),
  foreign key (area_id, counter_id) references limit_counters (area_id, id),
  check ((ended_at is not null) = (state <> 'reserved'))
);
create index limit_reservations_counter_idx on limit_reservations (area_id, counter_id) where state = 'reserved';

-- ---------------------------------------------------------------------------------------------------------------------
-- The inbox (GTW-4)

create table approvals (
  area_id text not null,
  id text not null,
  run_id text not null,
  request_key text not null,
  digest text not null,                            -- of everything that is approved: action, input, release, case, amount, data that was seen
  request jsonb not null,                          -- as it was asked, with what the person sees
  role text not null,                              -- who may answer
  stand_in_role text,                              -- asked at `due_at`
  people_needed int not null default 1 check (people_needed in (1, 2)),
  state text not null default 'open' check (state in ('open', 'given', 'refused', 'over', 'withdrawn', 'used')),
  created_at timestamptz not null,
  remind_at timestamptz,
  due_at timestamptz,
  ends_at timestamptz not null,
  reminded_at timestamptz,
  stand_in_asked_at timestamptz,
  ended_at timestamptz,
  used_by text,                                    -- the `request_key` of the one action that used it
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((state = 'open') = (ended_at is null)),
  check ((state = 'used') = (used_by is not null))
);
create index approvals_open_idx on approvals (area_id, role, created_at) where state = 'open';
create unique index approvals_request_idx on approvals (area_id, run_id, request_key, digest);
create index approvals_due_idx on approvals (ends_at) where state = 'open';

create table questions (
  area_id text not null,
  id text not null,
  run_id text not null,
  request_key text not null,
  request jsonb not null,                          -- as it was asked, with the form of the answer
  role text not null,
  stand_in_role text,
  state text not null default 'open' check (state in ('open', 'answered', 'over', 'withdrawn')),
  answer jsonb, answer_digest text, answer_size bigint,
  created_at timestamptz not null,
  remind_at timestamptz,
  due_at timestamptz,
  ends_at timestamptz not null,
  reminded_at timestamptz,
  stand_in_asked_at timestamptz,
  ended_at timestamptz,
  primary key (area_id, id),
  unique (area_id, run_id, request_key),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((state = 'open') = (ended_at is null))
);
create index questions_open_idx on questions (area_id, role, created_at) where state = 'open';
create index questions_due_idx on questions (ends_at) where state = 'open';

-- What a person answered. The program can only add rows.
create table decisions (
  area_id text not null,
  id text not null,
  approval_id text,
  question_id text,
  person_id text not null references people (id),
  answer text not null check (answer in ('yes', 'no', 'ask_back', 'answered')),
  reason text,
  wanted jsonb,                                    -- with a no: the input that the person wants instead
  seen_digest text not null,                       -- of what the person saw
  as_stand_in boolean not null default false,
  at timestamptz not null,
  primary key (area_id, id),
  foreign key (area_id, approval_id) references approvals (area_id, id),
  foreign key (area_id, question_id) references questions (area_id, id),
  check ((approval_id is null) <> (question_id is null)),
  check ((question_id is not null) = (answer = 'answered'))
);
create unique index decisions_once_idx on decisions (area_id, approval_id, person_id) where answer in ('yes', 'no');
create index decisions_question_idx on decisions (area_id, question_id) where question_id is not null;

-- ---------------------------------------------------------------------------------------------------------------------
-- What an agent saw (KDL-4), the state of the business map (ONT-7), and the stop switches (RTM-10)

create table observations (
  area_id text not null,
  id text not null,
  run_id text not null,
  tool_kind text not null check (tool_kind in ('read', 'action')),
  tool text not null,
  input jsonb not null,                            -- the question to the system
  for_person text,                                 -- whose rights it was read with
  at timestamptz not null,
  version text,                                    -- of the record, when the system tells one
  digest text not null,                            -- of the answer
  kept_digest text not null,                       -- the bytes in the object store, encrypted, until `keep_until`
  kept_size bigint not null check (kept_size >= 0),
  key_id text,
  keep_until timestamptz not null,
  deleted_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index observations_run_idx on observations (area_id, run_id, at);
create index observations_keep_idx on observations (keep_until) where deleted_at is null;

create table entry_states (
  area_id text not null references areas (id),
  package text not null,
  entry text not null,                             -- the id of the object, link, rule or action
  digest text not null,                            -- of the version of the entry that the state is about
  state text not null check (state in ('draft', 'tested', 'approved', 'outdated')),
  reason text,
  changed_by text,
  changed_at timestamptz not null,
  looked_at timestamptz,
  ends_at timestamptz,                             -- the end date of a rule
  primary key (area_id, package, entry)
);

-- `area_id` is null for a stop of the whole Runtime, which every area sees and only an administrator sets.
create table stops (
  id text primary key,
  area_id text references areas (id),
  covers text not null check (covers in ('run', 'agent', 'workflow', 'tool', 'connection', 'model', 'area', 'runtime')),
  target text not null default '',
  form text not null check (form in ('pause', 'end')),
  reason text not null check (length(reason) between 1 and 2000),
  set_by text not null,
  set_at timestamptz not null,
  reminded_at timestamptz,
  ended_by text,
  ended_at timestamptz,
  end_reason text,
  check ((covers = 'runtime') = (area_id is null)),
  check ((covers in ('area', 'runtime')) = (target = '')),
  check ((ended_at is null) = (ended_by is null) and (ended_at is null) = (end_reason is null))
);
create index stops_open_idx on stops (area_id) where ended_at is null;

-- ---------------------------------------------------------------------------------------------------------------------
-- The rights of the program, table by table. No TRUNCATE, no REFERENCES, no TRIGGER, and no right on a later table
-- unless its migration says so.

-- Rows that change and are never deleted: they are what the record points to.
grant select, insert, update on
  areas, people, access_keys, active_releases, triggers, cases, runs, run_steps, action_attempts, limit_counters,
  limit_reservations, approvals, questions, stops
  to nexgile_agents;
-- Rows that may go.
grant select, insert, update, delete on
  sign_ins, area_roles, releases, connections, secrets, trigger_events, observations, entry_states
  to nexgile_agents;
-- Rows that nobody changes.
grant select, insert on run_events, area_events, decisions to nexgile_agents;
grant select on program_versions to nexgile_agents;

do $$
declare
  t text;
begin
  for t in
    select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'area_id' and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  loop
    execute format('alter table %I enable row level security', t);
    -- for the owner of the tables too: a program that connects as the owner by mistake is still held to its area
    execute format('alter table %I force row level security', t);
    if t = 'stops' then
      -- seen in every area, set by an administrator
      create policy one_area on stops
        using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*'
          or (area_id is null and coalesce(current_setting('agent_runtime.area_id', true), '') <> ''))
        with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
    else
      execute format($policy$
        create policy one_area on %I
          using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
          with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      $policy$, t);
    end if;
  end loop;
end $$;
-- An area is its own: in the transaction of an area only its row is seen.
alter table areas enable row level security;
alter table areas force row level security;
create policy one_area on areas
  using (id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
