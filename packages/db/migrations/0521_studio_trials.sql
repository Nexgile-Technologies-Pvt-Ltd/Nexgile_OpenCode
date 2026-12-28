-- HST-1 (#2085): a Runtime for trials that Nexgile runs (apps/platform-api/src/studio/hosted, docs/agents/trial-runtime.md). One organisation has
-- one at a time: a machine with a volume of its own, which holds the Runtime, its database and made-up business systems.
--
-- studio_trials: one trial, from the press to its end. The row is written before anything is made outside, and names everything by its own id, so
-- whatever a crash leaves behind is found and taken away.
--   label: the first part of its address; made up, so that nobody can guess the address of another one.
--   state: `making` until the first time that everything works, `ready`, `sleeping` (nobody used it), `waking`, `ending` (it is being deleted) and
--   `ended`. space_at, database_at, answers_at, connected_at: the four steps of `making`, when each was done.
--   machine_id, machine_ref: the machine of now and what the provider calls it. A machine is new after each sleep; the volume stays.
--   machine_url: where the platform reaches it. keys_encrypted: what the two say to each other, new with each machine, with the organisation's key.
--   runtime_id: its row among the Runtimes of the organisation, as any Runtime has one.
--   spent_usd: what its models cost; the calls that are under way are in studio_trial_calls. awake_seconds, awake_since: how long its machine ran.
--   last_used_at: when somebody last had a page of it open, or its models worked. next_at: when the service looks at it again; tries, problem: what
--   failed, how often in a row. Three times after its end it is looked at once more, for what the provider made too late. held_by, held_until: the
--   program that works on it, for a minute at a time.
--   ended_why: the last day was over (`over`), somebody of the organisation (`asked`) or an operator (`operator`) ended it, it could not be made
--   (`failed`), or the organisation is deleted (`organization`). proof: what was deleted, when, and when the provider said that it is not there any
--   more: kinds and times. No name and no text of the trial is in it.
--
-- studio_trial_passes: who may open it in a browser: a code that works once for a minute, and the pass that a browser gets for it. Only their SHA-256.
-- A pass belongs to a session of the person, and goes with the trial.
--
-- studio_trial_calls: what a call of a model that is under way costs at most, so that many at once do not go over the limit together.
--
-- studio_trials_open(): how many there are in the whole installation, for the limit of all. A request of an organisation cannot count them itself.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys
-- starting with org_id. Expand only: three new tables and a function.
create table studio_trials (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  label text not null check (label ~ '^[a-z0-9]{20}$'),
  state text not null default 'making' check (state in ('making', 'ready', 'sleeping', 'waking', 'ending', 'ended')),
  place text not null check (length(place) between 1 and 100),
  asked_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  ends_at timestamptz not null,
  limit_usd numeric not null check (limit_usd > 0),
  spent_usd numeric not null default 0 check (spent_usd >= 0),
  space_at timestamptz,
  database_at timestamptz,
  answers_at timestamptz,
  connected_at timestamptz,
  ready_at timestamptz,
  machine_id uuid,
  machine_ref text check (length(machine_ref) between 1 and 200),
  machine_url text check (length(machine_url) between 1 and 500),
  keys_encrypted bytea check (octet_length(keys_encrypted) <= 4096),
  runtime_id uuid,
  runtime_version text check (length(runtime_version) between 1 and 60),
  state_at timestamptz not null,
  awake_since timestamptz,
  awake_seconds bigint not null default 0 check (awake_seconds >= 0),
  last_used_at timestamptz,
  tries smallint not null default 0 check (tries >= 0),
  next_at timestamptz,
  held_by uuid,
  held_until timestamptz,
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  told_at timestamptz,
  ended_at timestamptz,
  ended_why text check (ended_why in ('over', 'asked', 'operator', 'failed', 'organization')),
  ended_by uuid references users(id) on delete set null,
  proof jsonb check (jsonb_typeof(proof) = 'object' and octet_length(proof::text) <= 65536),
  primary key (org_id, id),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete set null (runtime_id),
  check (ends_at > created_at),
  check ((held_by is null) = (held_until is null)),
  check (state = 'ended' or next_at is not null),
  check ((state = 'ended') = (ended_at is not null)),
  check ((state in ('ending', 'ended')) = (ended_why is not null)),
  check (state <> 'ended' or (machine_id is null and keys_encrypted is null and proof is not null))
);
-- A request names a trial by its address, before its organisation is known.
create unique index studio_trials_label on studio_trials (label);
create unique index studio_trials_id on studio_trials (id);
-- One at a time.
create unique index studio_trials_open on studio_trials (org_id) where state <> 'ended';
create index studio_trials_next on studio_trials (next_at) where next_at is not null;
create index studio_trials_runtime on studio_trials (org_id, runtime_id) where runtime_id is not null;
create index studio_trials_asked_by on studio_trials (asked_by) where asked_by is not null;
create index studio_trials_ended_by on studio_trials (ended_by) where ended_by is not null;
alter table studio_trials enable row level security;
alter table studio_trials force row level security;
create policy org_isolation on studio_trials
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_trials as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_trials as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_trials as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_trial_passes (
  org_id uuid not null,
  trial_id uuid not null,
  hash bytea not null check (octet_length(hash) = 32),
  kind text not null check (kind in ('code', 'pass')),
  user_id uuid not null references users(id) on delete cascade,
  session_id uuid not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  primary key (org_id, trial_id, hash),
  foreign key (org_id, trial_id) references studio_trials (org_id, id) on delete cascade
);
create unique index studio_trial_passes_hash on studio_trial_passes (hash);
create index studio_trial_passes_user on studio_trial_passes (user_id);
create index studio_trial_passes_expires on studio_trial_passes (expires_at);
alter table studio_trial_passes enable row level security;
alter table studio_trial_passes force row level security;
create policy org_isolation on studio_trial_passes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_trial_passes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_trial_passes as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_trial_passes as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_trial_calls (
  org_id uuid not null,
  trial_id uuid not null,
  id uuid not null,
  usd numeric not null check (usd >= 0),
  at timestamptz not null,
  primary key (org_id, trial_id, id),
  foreign key (org_id, trial_id) references studio_trials (org_id, id) on delete cascade
);
create index studio_trial_calls_at on studio_trial_calls (at);
alter table studio_trial_calls enable row level security;
alter table studio_trial_calls force row level security;
create policy org_isolation on studio_trial_calls
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_trial_calls as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_trial_calls as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_trial_calls as restrictive for select to nexgile_app using ((select public.guest_open()));

create function studio_trials_open() returns integer
language sql stable security definer set search_path = pg_catalog, public as $$
  select count(*)::int from public.studio_trials where state <> 'ended'
$$;
revoke all on function studio_trials_open() from public;
grant execute on function studio_trials_open() to nexgile_app;
