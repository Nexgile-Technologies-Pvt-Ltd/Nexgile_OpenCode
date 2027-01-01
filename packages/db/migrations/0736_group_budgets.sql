-- CTL-2 (#2382): budgets for groups, and asking for more (docs/cloud/budgets.md, "Groups" and "Asking for more").
--
-- spend_group_budgets: what the people of a group may spend: together (share 'shared') or each of them ('each', in place of what holds for each person, one
--   for a kind of work). The group is one that was made here or one of the company's directory, and its budgets go with it. owner_user_id decides about
--   requests and hears of the warning and the end; without one, whoever may manage budgets does.
-- spend_group_notices: a warning and an end are told once for each budget, period and person or group, as spend_notices.
-- spend_group_choices: which group's shared budget counts for a person in several groups, where somebody chose it.
-- spend_groups: the groups that use was recorded for, by the name that they had last, so that a report names one that was deleted.
-- spend_requests: a person asks for more of a budget, and what was said. The budget is named by whom it is for, its kind of work and its period, so that a
--   budget that is changed meanwhile keeps what was given. A yes adds granted_microusd until until_at, which is never after the end of the period that it was
--   asked in. budget_id: the budget of the group that it was about, whose owner may answer: without a reference, as group_id. told_all_at: when everybody who may manage budgets was told, because the first one did not answer.
-- spend_purses.group_id, spend_entries.group_id: the group that the person counted in at that moment, by its id alone: a group that goes leaves its use there.
-- spend_entries.repositories: the names of the repositories of the workspace at that moment, for the report.
-- spend_orgs: raise_microusd, raise_on: how much a person gets once a week without asking anybody; groups_mark: who was in the groups with budgets when it was
--   looked at last; groups_at: since when use is recorded for groups (what is from before was given to them once).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies. No guest_limit policy: what a
-- guest asks for counts too, and a guest may ask for more.
-- Expand only: new tables, and new columns that may be empty.
create table spend_group_budgets (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  group_id uuid,
  directory_group_id uuid,
  share text not null check (share in ('shared', 'each')),
  work text not null default 'all' check (work ~ '^[a-z][a-z_]{0,31}$'),
  period text not null check (period in ('day', 'week', 'month')),
  amount_microusd bigint not null check (amount_microusd >= 0),
  warn_percent int not null default 80 check (warn_percent between 1 and 100),
  owner_user_id uuid,
  version int not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  check (num_nonnulls(group_id, directory_group_id) = 1),
  foreign key (org_id, group_id) references org_groups (org_id, id) on delete cascade,
  foreign key (org_id, directory_group_id) references org_directory_groups (org_id, id) on delete cascade,
  foreign key (org_id, owner_user_id) references memberships (org_id, user_id) on delete set null (owner_user_id)
);
create unique index spend_group_budgets_shared_once on spend_group_budgets (org_id, coalesce(group_id, directory_group_id), work, period) where share = 'shared';
create unique index spend_group_budgets_each_once on spend_group_budgets (org_id, coalesce(group_id, directory_group_id), work) where share = 'each';
create index spend_group_budgets_group_idx on spend_group_budgets (org_id, group_id) where group_id is not null;
create index spend_group_budgets_directory_idx on spend_group_budgets (org_id, directory_group_id) where directory_group_id is not null;
create index spend_group_budgets_owner_idx on spend_group_budgets (org_id, owner_user_id) where owner_user_id is not null;
create index spend_group_budgets_created_by_idx on spend_group_budgets (created_by) where created_by is not null;
create index spend_group_budgets_updated_by_idx on spend_group_budgets (updated_by) where updated_by is not null;

create table spend_group_notices (
  org_id uuid not null,
  budget_id uuid not null,
  subject text not null check (char_length(subject) <= 100),
  period_start timestamptz not null,
  mark text not null check (mark in ('warning', 'end')),
  sent_at timestamptz not null default now(),
  primary key (org_id, budget_id, subject, period_start, mark),
  foreign key (org_id, budget_id) references spend_group_budgets (org_id, id) on delete cascade
);
create index spend_group_notices_sent_idx on spend_group_notices (sent_at);

create table spend_group_choices (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null,
  group_id uuid,
  directory_group_id uuid,
  chosen_by uuid references users(id) on delete set null,
  chosen_at timestamptz not null default now(),
  primary key (org_id, user_id),
  check (num_nonnulls(group_id, directory_group_id) = 1),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, group_id) references org_groups (org_id, id) on delete cascade,
  foreign key (org_id, directory_group_id) references org_directory_groups (org_id, id) on delete cascade
);
create index spend_group_choices_group_idx on spend_group_choices (org_id, group_id) where group_id is not null;
create index spend_group_choices_directory_idx on spend_group_choices (org_id, directory_group_id) where directory_group_id is not null;
create index spend_group_choices_chosen_by_idx on spend_group_choices (chosen_by) where chosen_by is not null;

create table spend_groups (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 256),
  from_directory boolean not null,
  primary key (org_id, id)
);

create table spend_requests (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  scope text not null check (scope in ('person', 'group', 'organization')),
  group_id uuid,
  budget_id uuid,
  work text not null check (work ~ '^[a-z][a-z_]{0,31}$'),
  period text not null check (period in ('day', 'week', 'month')),
  period_start timestamptz not null,
  period_end timestamptz not null,
  amount_microusd bigint not null check (amount_microusd > 0),
  until_at timestamptz not null,
  reason text not null default '' check (char_length(reason) <= 1000),
  state text not null default 'waiting' check (state in ('waiting', 'granted', 'refused', 'withdrawn')),
  granted_microusd bigint check (granted_microusd > 0),
  by_rule boolean not null default false,
  first_user_id uuid references users(id) on delete set null,
  tell_all_at timestamptz,
  told_all_at timestamptz,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  is_over boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  check ((scope = 'group') = (group_id is not null)),
  check (until_at <= period_end),
  check ((state = 'granted') = (granted_microusd is not null)),
  check ((state = 'waiting') = (decided_at is null))
);
create index spend_requests_open_idx on spend_requests (org_id, until_at) where not is_over;
create index spend_requests_list_idx on spend_requests (org_id, created_at desc, id desc);
create index spend_requests_due_idx on spend_requests (until_at) where not is_over;
create index spend_requests_person_idx on spend_requests (user_id);
create index spend_requests_first_idx on spend_requests (first_user_id) where first_user_id is not null;
create index spend_requests_decided_by_idx on spend_requests (decided_by) where decided_by is not null;

alter table spend_purses add column group_id uuid;
alter table spend_entries add column group_id uuid;
alter table spend_entries add column repositories text;
alter table spend_orgs add column raise_on boolean not null default false;
alter table spend_orgs add column raise_microusd bigint not null default 20000000;
alter table spend_orgs add column groups_mark text;
alter table spend_orgs add column groups_at timestamptz;

do $$
declare
  t text;
begin
  foreach t in array array['spend_group_budgets', 'spend_group_notices', 'spend_group_choices', 'spend_groups', 'spend_requests'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end
$$;
