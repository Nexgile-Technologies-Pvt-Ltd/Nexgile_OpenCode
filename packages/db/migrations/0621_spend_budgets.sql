-- CTL-1 (#2381): budgets in money for the organisation and for each person, whoever pays the model (docs/cloud/budgets.md).
--
-- spend_budgets: what may be spent in a day, a week or a month (in the time zone of the organisation): by the organisation, by each person, or by one
--   person in place of what holds for each (an exception, which ends with the membership; without an amount: no limit). work is 'all', or one kind of work ('chat', 'automation', ...).
-- spend_entries: one row for each use of a model that costs, unique by the key of what reported it, so that a report that comes twice counts once.
--   user_id is empty for work that belongs to nobody, or to somebody who left. priced is false when nobody knows a price for the model: it counts as 0.
-- spend_buckets: sums of 15 minutes, the largest step that begins at midnight in every time zone. subject is '' for the organisation and 'user:<id>' for
--   a person. A reader adds the slots; a writer takes one of them at random, so that many writers do not wait for one row.
-- spend_purses: the small amounts that a runner may use up before it asks again (without a workspace: one answer of Cowork's chat, which the platform asks
--   for by itself). told is what the runner says it used, measured what calls of a turn that goes on cost by the runner's own measure (the turn's report
--   takes its place), recorded what came as use, most the most that was told and measured together: what was said and never recorded (a killed runner, a
--   changed report) is counted as spent when the purse is settled (gap_microusd).
-- spend_notices: a warning and an end are told once for each budget, period and person.
-- spend_orgs: a number that goes up with each change of a budget (runners then ask again), and whether the use before was copied from usage_events.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies. No guest_limit
-- policy: what a guest asks for counts too, in a transaction of their own.
-- Expand only: new tables.
create table spend_budgets (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  scope text not null check (scope ~ '^[a-z][a-z_]{0,31}$'),
  user_id uuid,
  work text not null default 'all' check (work ~ '^[a-z][a-z_]{0,31}$'),
  period text not null check (period in ('day', 'week', 'month')),
  amount_microusd bigint check (amount_microusd >= 0),
  warn_percent int not null default 80 check (warn_percent between 1 and 100),
  version int not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  check ((scope = 'person') = (user_id is not null)),
  check (amount_microusd is not null or scope = 'person')
);
create unique index spend_budgets_once on spend_budgets (org_id, scope, work, period) where user_id is null;
create unique index spend_budgets_person_once on spend_budgets (org_id, user_id, work, period) where user_id is not null;
create index spend_budgets_user_id_idx on spend_budgets (user_id) where user_id is not null;
create index spend_budgets_created_by_idx on spend_budgets (created_by) where created_by is not null;
create index spend_budgets_updated_by_idx on spend_budgets (updated_by) where updated_by is not null;

create table spend_entries (
  org_id uuid not null references organizations(id) on delete cascade,
  key text not null check (char_length(key) between 1 and 300),
  at timestamptz not null,
  user_id uuid references users(id) on delete set null,
  workspace_id uuid,
  session_id text check (char_length(session_id) <= 200),
  thread_id text check (char_length(thread_id) <= 200),
  work text not null check (work ~ '^[a-z][a-z_]{0,31}$'),
  model text not null check (char_length(model) between 1 and 200),
  connection_kind text not null check (connection_kind in ('byok', 'platform')),
  microusd bigint not null check (microusd >= 0),
  priced boolean not null default true,
  purse_id uuid,
  recorded_at timestamptz not null default now(),
  primary key (org_id, key)
);
create index spend_entries_org_at_idx on spend_entries (org_id, at);
create index spend_entries_person_idx on spend_entries (org_id, user_id, at desc) where user_id is not null;
create index spend_entries_user_id_idx on spend_entries (user_id) where user_id is not null;
create index spend_entries_unpriced_idx on spend_entries (org_id, at) where not priced;
create index spend_entries_old_idx on spend_entries (at);

create table spend_buckets (
  org_id uuid not null references organizations(id) on delete cascade,
  subject text not null check (char_length(subject) <= 100),
  at timestamptz not null,
  work text not null check (work ~ '^[a-z][a-z_]{0,31}$'),
  slot smallint not null default 0 check (slot between 0 and 15),
  microusd bigint not null check (microusd >= 0),
  primary key (org_id, subject, at, work, slot)
);
create index spend_buckets_old_idx on spend_buckets (at);

create table spend_purses (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  workspace_id uuid,
  runner_instance_id uuid,
  user_id uuid references users(id) on delete set null,
  work text not null check (work ~ '^[a-z][a-z_]{0,31}$'),
  granted_microusd bigint not null default 0 check (granted_microusd >= 0),
  told_microusd bigint not null default 0 check (told_microusd >= 0),
  measured_microusd bigint not null default 0 check (measured_microusd >= 0),
  most_microusd bigint not null default 0 check (most_microusd >= 0),
  recorded_microusd bigint not null default 0 check (recorded_microusd >= 0),
  gap_microusd bigint not null default 0 check (gap_microusd >= 0),
  opened_at timestamptz not null,
  seen_at timestamptz not null,
  closed_at timestamptz,
  settled_at timestamptz,
  primary key (org_id, id),
  check (settled_at is null or closed_at is not null)
);
create index spend_purses_open_idx on spend_purses (org_id, user_id) where settled_at is null;
create index spend_purses_seen_idx on spend_purses (seen_at) where settled_at is null;
create index spend_purses_old_idx on spend_purses (settled_at) where settled_at is not null;
create index spend_purses_user_id_idx on spend_purses (user_id) where user_id is not null;

create table spend_notices (
  org_id uuid not null,
  budget_id uuid not null,
  subject text not null check (char_length(subject) <= 100),
  period_start timestamptz not null,
  mark text not null check (mark in ('warning', 'end')),
  sent_at timestamptz not null default now(),
  primary key (org_id, budget_id, subject, period_start, mark),
  foreign key (org_id, budget_id) references spend_budgets (org_id, id) on delete cascade
);
create index spend_notices_sent_idx on spend_notices (sent_at);

create table spend_orgs (
  org_id uuid primary key references organizations(id) on delete cascade,
  version int not null default 1 check (version >= 1),
  history_copied_at timestamptz
);

do $$
declare
  t text;
begin
  foreach t in array array['spend_budgets', 'spend_entries', 'spend_buckets', 'spend_purses', 'spend_notices', 'spend_orgs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end
$$;
