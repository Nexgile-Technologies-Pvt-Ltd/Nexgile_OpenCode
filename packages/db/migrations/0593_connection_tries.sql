-- SWI-2 (#2272): connections to other systems are tried with a real account, step by step, by the people who run the product
-- (apps/platform-api/src/specs/connection-tries, docs/specs/connection-tries.md).
--
-- connection_tries: a try in one organisation. One at a time for each system, wherever it is tried.
-- connection_try_steps: how each step of it stands: what the last look counted, why it did not pass, and with which code. Never a secret, a name
-- or a text.
-- connection_refusals: how often something that was sent to an organisation was not taken, and why: an email, a message of a chat. A word of
-- ours and a number for each day, kept for 30 days: nobody who sent it, and nothing of what it said.
--
-- connection_proofs: what is left of a try in which every step was seen. It says nothing of an organisation, so it has no org_id and stays
-- when that organisation is deleted. Only the platform's own role reaches it (GLOBAL_TABLES.md).
--
-- Tenant convention for the first three: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies. Expand only: four new tables.
create table connection_tries (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  place text not null check (place ~ '^[a-z][a-z_]{0,39}$'),
  started_by uuid references users(id) on delete set null,
  started_at timestamptz not null,
  ended_at timestamptz,
  ended_how text check (ended_how in ('passed', 'given_up')),
  primary key (org_id, id),
  check ((ended_at is null) = (ended_how is null))
);
create unique index connection_tries_going_key on connection_tries (place) where ended_at is null;
create index connection_tries_place_idx on connection_tries (org_id, place, started_at desc);
create index connection_tries_started_by_idx on connection_tries (started_by) where started_by is not null;

create table connection_try_steps (
  org_id uuid not null,
  try_id uuid not null,
  step text not null check (step ~ '^[a-z][a-z0-9_]{0,59}$'),
  state text not null check (state in ('waiting', 'failed', 'passed')),
  seen jsonb not null default '[]' check (jsonb_typeof(seen) = 'array' and octet_length(seen::text) <= 2048),
  wrong text check (wrong ~ '^[a-z][a-z0-9_]{0,59}$'),
  times integer not null check (times >= 1),
  at timestamptz not null,
  code_version integer not null check (code_version >= 1),
  version text not null check (char_length(version) between 1 and 100),
  primary key (org_id, try_id, step),
  foreign key (org_id, try_id) references connection_tries (org_id, id) on delete cascade
);

create table connection_refusals (
  org_id uuid not null references organizations(id) on delete cascade,
  place text not null check (place ~ '^[a-z][a-z_]{0,39}$'),
  day date not null,
  reason text not null check (reason ~ '^[a-z][a-z0-9_]{0,59}$'),
  n integer not null check (n >= 1),
  last_at timestamptz not null,
  primary key (org_id, place, day, reason)
);

create table connection_proofs (
  id uuid primary key,
  place text not null check (place ~ '^[a-z][a-z_]{0,39}$'),
  code_version integer not null check (code_version >= 1),
  version text not null check (char_length(version) between 1 and 100),
  at timestamptz not null,
  tried_by uuid references users(id) on delete set null,
  steps jsonb not null check (jsonb_typeof(steps) = 'array' and octet_length(steps::text) <= 16384)
);
create index connection_proofs_newest_idx on connection_proofs (place, at desc, id desc);
create index connection_proofs_tried_by_idx on connection_proofs (tried_by) where tried_by is not null;
revoke all on connection_proofs from nexgile_app;

do $$
declare
  of_table text;
begin
  foreach of_table in array array['connection_tries', 'connection_try_steps', 'connection_refusals'] loop
    execute format('alter table %I enable row level security', of_table);
    execute format('alter table %I force row level security', of_table);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, of_table);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', of_table);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', of_table);
  end loop;
end
$$;
