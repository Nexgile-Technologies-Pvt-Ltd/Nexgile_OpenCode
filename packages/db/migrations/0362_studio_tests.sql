-- EVL-4 (#1426): test sets of Studio's projects from settled cases of the company (apps/platform-api/src/studio/tests, docs/agents/test-sets.md).
-- The tests that a rule makes itself and those by hand are files of the package (studio_files). A settled case is not: there can be
-- thousands, they come from the company's own books, and a part of them is locked, which no file of a package can be, because everybody who
-- improves the agent reads the package.
--
-- studio_test_sets: what the cases of a set test (`tests_kind`, `tests_id`: a rule, an agent or a workflow of the package), and who owns the
-- set and answers its questions. `secret`: the ids of the cases are made with it (HMAC), so that the same case is known again in the next
-- file, and nobody can check a guess about a person against an id. `reading`: which column of the last file held what, for the next one.
--
-- studio_test_cases: what went in, what people decided, and what is right. Personal data was replaced before the row was written. `said`: each
-- different decision about this input, with its day and how often it was made. `right_answer`: what the test expects; null while somebody has
-- to say who was right (`state` open, `because`) and for a case that is left out. `who_was_right`: the people of then, today's rule, or
-- neither. `locked`: only Owners and Admins read it, everybody else sees how many of the locked ones pass. The answers are `json` and not
-- `jsonb`, because the order of the fields is the order in which a person reads them.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- indexes starting with org_id.

create table studio_test_sets (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  title text not null check (length(title) between 1 and 200),
  tests_kind text not null check (tests_kind in ('rule', 'agent', 'workflow')),
  tests_id text collate "C" not null check (length(tests_id) between 1 and 64),
  owner_id uuid references users(id) on delete set null,
  secret text not null check (length(secret) = 64),
  reading json check (octet_length(reading::text) <= 262144),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, project_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
alter table studio_test_sets enable row level security;
alter table studio_test_sets force row level security;
create policy org_isolation on studio_test_sets
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_test_sets as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_test_sets for select to nexgile_backup using (true);
create policy guest_limit on studio_test_sets as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_test_cases (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  set_id uuid not null,
  case_id text collate "C" not null check (case_id ~ '^[0-9a-f]{16}$'),
  state text not null check (state in ('ready', 'open', 'left_out')),
  because text check (because in ('two_decisions', 'rule_differs')),
  locked boolean not null default false,
  revision integer not null default 1 check (revision >= 1),
  input json not null check (octet_length(input::text) <= 262144),
  start json check (octet_length(start::text) <= 262144),
  day date,
  said json not null check (octet_length(said::text) <= 262144),
  right_answer json check (octet_length(right_answer::text) <= 262144),
  who_was_right text check (who_was_right in ('person', 'rule', 'other')),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  note text not null default '' check (length(note) <= 1000),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (org_id, set_id, case_id),
  foreign key (org_id, project_id, set_id) references studio_test_sets (org_id, project_id, id) on delete cascade,
  check ((state = 'ready') = (right_answer is not null)),
  check ((state = 'open') = (because is not null))
);
create index studio_test_cases_org_id_project_idx on studio_test_cases (org_id, project_id, set_id, state, locked);
alter table studio_test_cases enable row level security;
alter table studio_test_cases force row level security;
create policy org_isolation on studio_test_cases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_test_cases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_test_cases for select to nexgile_backup using (true);
create policy guest_limit on studio_test_cases as restrictive for select to nexgile_app using ((select public.guest_open()));
