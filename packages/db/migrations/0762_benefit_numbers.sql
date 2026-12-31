-- CTL-11 (#2391): numbers that show whether the work of agents helps (docs/cloud/benefit.md, apps/platform-api/src/benefit). Written once a day, and read by
-- the page Settings, Benefit.
--
-- What is known (facts), from which everything can be worked out again:
-- benefit_repositories: a repository whose pull requests are read. looked_at: when the last look that succeeded began; looked_from: how far back the looks
--   reached; not_before, problem: its Git host did not answer, and since when it may be asked again.
-- benefit_requests: one pull request, without its title or a line of its text. made_by: an agent, a person, or another program. work: what the agent was asked
--   for ('' for the others). user_id: for whom the agent worked, or who opened it. place: the group that they counted in ('none': in none; null: not worked out
--   yet). threads: the first eight letters of the ids of the threads that made it. is_changed: a person added commits after it was opened; null: nobody knows.
--   takes_back, takes_back_commits: what it takes back itself. cost_microusd: what its threads used; null: not known.
-- benefit_days: who used an agent on which day, in which thread, and what it cost. Without a person: a schedule, or somebody who was deleted.
-- benefit_threads: a thread whose agent finished. It stays when the workspace is deleted.
--
-- The sums, without a person:
-- benefit_sums: one row for a day, who made it, the kind of work, the repository (the nil UUID: none) and the group. merge_minutes: the minutes from opened to
--   merged of each, for the one in the middle. changed_of, cost_of: of how many this is known.
-- benefit_people: how many people used an agent in a day, a week (from its Monday) or a month, and of how many. place 'all': the organisation.
--
-- benefit_orgs: what the organisation entered (request_minutes, look_minutes: how long one pull request, and looking at one, takes a person; people_shown: a
--   list of single people is shown), with a version for two who change it at once; and how far the count is: began_on: the first day that is known;
--   counted_until: the last day that is in the sums; asked_from, asked_at: somebody wants it worked out again from this day on.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Expand only: new
-- tables, which the release before does not name.
create table benefit_orgs (
  org_id uuid primary key references organizations (id) on delete cascade,
  request_minutes integer check (request_minutes between 1 and 6000),
  look_minutes integer check (look_minutes between 0 and 6000),
  people_shown boolean not null default false,
  people_shown_at timestamptz,
  version integer not null default 1 check (version >= 1),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz,
  time_zone text check (char_length(time_zone) between 1 and 100),
  began_on date,
  counted_until date,
  counted_at timestamptz,
  asked_from date,
  asked_at timestamptz,
  check ((asked_from is null) = (asked_at is null)),
  check ((counted_until is null) = (counted_at is null))
);
create index benefit_orgs_updated_by_idx on benefit_orgs (updated_by) where updated_by is not null;

create table benefit_repositories (
  org_id uuid not null,
  repository_id uuid not null,
  looked_from date,
  looked_at timestamptz,
  not_before timestamptz,
  problem text check (problem in ('away', 'limited', 'refused', 'scope', 'gone')),
  primary key (org_id, repository_id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);

create table benefit_requests (
  org_id uuid not null,
  repository_id uuid not null,
  number integer not null check (number > 0),
  state text not null check (state in ('open', 'merged', 'closed')),
  made_by text not null check (made_by in ('agent', 'person', 'program')),
  work text not null default '' check (char_length(work) <= 30),
  user_id uuid references users (id) on delete set null,
  place text check (place = 'none' or place ~ '^[0-9a-f-]{36}$'),
  threads text[] not null default '{}' check (cardinality(threads) <= 50),
  opened_at timestamptz not null,
  ended_at timestamptz,
  is_changed boolean,
  takes_back integer[] not null default '{}' check (cardinality(takes_back) <= 100),
  takes_back_commits text[] not null default '{}' check (cardinality(takes_back_commits) <= 100),
  merge_commit text check (merge_commit ~ '^[0-9a-f]{7,64}$'),
  cost_microusd bigint check (cost_microusd >= 0),
  read_at timestamptz not null,
  primary key (org_id, repository_id, number),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  check ((state = 'open') = (ended_at is null))
);
create index benefit_requests_user_id_idx on benefit_requests (user_id) where user_id is not null;
create index benefit_requests_ended_idx on benefit_requests (ended_at);

create table benefit_days (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  day date not null,
  user_id uuid references users (id) on delete set null,
  place text not null default 'none' check (place = 'none' or place ~ '^[0-9a-f-]{36}$'),
  thread text not null default '' check (char_length(thread) <= 8),
  work text not null default '' check (char_length(work) <= 30),
  microusd bigint not null default 0 check (microusd >= 0)
);
create index benefit_days_org_idx on benefit_days (org_id, day, user_id);
create index benefit_days_thread_idx on benefit_days (org_id, thread, day) where thread <> '';
create index benefit_days_user_id_idx on benefit_days (user_id, day) where user_id is not null;
create index benefit_days_old_idx on benefit_days (day);

create table benefit_threads (
  org_id uuid not null references organizations (id) on delete cascade,
  workspace_id uuid not null,
  thread text not null check (char_length(thread) between 1 and 200),
  ended_at timestamptz not null,
  user_id uuid references users (id) on delete set null,
  place text not null default 'none' check (place = 'none' or place ~ '^[0-9a-f-]{36}$'),
  repository_id uuid,
  work text not null default '' check (char_length(work) <= 30),
  primary key (org_id, workspace_id, thread)
);
create index benefit_threads_user_id_idx on benefit_threads (user_id) where user_id is not null;
create index benefit_threads_ended_idx on benefit_threads (ended_at);

create table benefit_sums (
  org_id uuid not null references organizations (id) on delete cascade,
  day date not null,
  made_by text not null check (made_by in ('agent', 'person', 'program')),
  work text not null check (char_length(work) <= 30),
  repository_id uuid not null,
  place text not null check (place = 'none' or place ~ '^[0-9a-f-]{36}$'),
  opened integer not null default 0 check (opened >= 0),
  merged integer not null default 0 check (merged >= 0),
  changed integer not null default 0 check (changed >= 0),
  changed_of integer not null default 0 check (changed_of >= changed),
  taken_back integer not null default 0 check (taken_back between 0 and merged),
  merge_minutes integer[] not null default '{}',
  cost_microusd bigint not null default 0 check (cost_microusd >= 0),
  cost_of integer not null default 0 check (cost_of >= 0),
  finished integer not null default 0 check (finished >= 0),
  primary key (org_id, day, made_by, work, repository_id, place)
);
create index benefit_sums_day_idx on benefit_sums (day);

create table benefit_people (
  org_id uuid not null references organizations (id) on delete cascade,
  span text not null check (span in ('day', 'week', 'month')),
  starts_on date not null,
  place text not null check (place in ('all', 'none') or place ~ '^[0-9a-f-]{36}$'),
  used integer not null check (used >= 0),
  of_people integer not null check (of_people >= used),
  primary key (org_id, span, starts_on, place)
);
create index benefit_people_starts_on_idx on benefit_people (starts_on);

do $$
declare t text;
begin
  foreach t in array array['benefit_orgs', 'benefit_repositories', 'benefit_requests', 'benefit_days', 'benefit_threads', 'benefit_sums', 'benefit_people'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
