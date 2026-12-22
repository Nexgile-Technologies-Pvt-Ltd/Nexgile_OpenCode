-- SCP-8: the business case of a feedback theme and the decisions about it
-- (apps/platform-api/src/feedback/cases.ts, docs/specs/feedback.md#business-cases).
--
-- feedback_theme_cases: at most one for each theme, made when someone starts it. `state`: open (`idea`, `working`,
-- `to_decide`) or decided (`yes`, `no`, `later`, whose `later_on` is the UTC day it comes back to `to_decide`). The six
-- texts are what the case says; `figures` holds its numbers, each with its unit and whether it is given (and from
-- where) or a guess: `{ "people": {…}|null, "valueAmount": {…}|null, "cost": {…}|null }`. `shipped_at` is when the
-- theme was marked shipped (null while it is not), `result_asked_at` when the people were asked, once, whether the
-- promised value came true, and `result` what they said.
--
-- feedback_theme_decisions: every decision, never changed or deleted while the theme is there: `yes`, `no`, `later`,
-- `reopened` (a person opened the case again) with who, when and why, and `returned` (the date of `later` came), which
-- nobody took and which has no reason.
--
-- People: created_by, updated_by, result_by and decided_by become null when the person is deleted. Tenant convention:
-- org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes
-- starting with org_id. Rows go with their theme, project and organisation. Expand only.

create table feedback_theme_cases (
  theme_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  state text not null default 'idea' check (state in ('idea', 'working', 'to_decide', 'yes', 'no', 'later')),
  later_on date,
  problem text check (char_length(problem) between 1 and 4000),
  audience text check (char_length(audience) between 1 and 1000),
  value text check (char_length(value) between 1 and 4000),
  measure text check (char_length(measure) between 1 and 1000),
  risks text check (char_length(risks) between 1 and 4000),
  do_nothing text check (char_length(do_nothing) between 1 and 4000),
  figures jsonb not null default '{}'::jsonb check (jsonb_typeof(figures) = 'object' and octet_length(figures::text) <= 8192),
  shipped_at timestamptz,
  result_asked_at timestamptz,
  result text check (result in ('yes', 'partly', 'no')),
  result_note text check (char_length(result_note) between 1 and 2000),
  result_by uuid references users(id) on delete set null,
  result_at timestamptz,
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, theme_id),
  check ((state = 'later') = (later_on is not null)),
  check ((result is null) = (result_at is null)),
  check (result is not null or result_note is null),
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- A project's cases (the Compare page), and what goes with a project.
create index feedback_theme_cases_project_idx on feedback_theme_cases (org_id, project_id, state);
-- The worker's reads across organisations: the cases whose date came, and those to ask about after they shipped.
create index feedback_theme_cases_later_idx on feedback_theme_cases (later_on) where state = 'later';
create index feedback_theme_cases_result_idx on feedback_theme_cases (shipped_at) where state = 'yes' and result is null and result_asked_at is null and shipped_at is not null;
alter table feedback_theme_cases enable row level security;
alter table feedback_theme_cases force row level security;
create policy org_isolation on feedback_theme_cases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_theme_cases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_theme_cases as permissive for select to nexgile_backup using (true);

create table feedback_theme_decisions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  theme_id uuid not null,
  decision text not null check (decision in ('yes', 'no', 'later', 'reopened', 'returned')),
  later_on date,
  reason text check (char_length(reason) between 1 and 2000),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz not null default now(),
  unique (org_id, id),
  check ((decision = 'later') = (later_on is not null)),
  check ((decision = 'returned') = (reason is null)),
  foreign key (org_id, theme_id) references feedback_theme_cases (org_id, theme_id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- A case's decisions, newest first.
create index feedback_theme_decisions_theme_idx on feedback_theme_decisions (org_id, theme_id, decided_at desc, id desc);
-- What goes with a project.
create index feedback_theme_decisions_project_idx on feedback_theme_decisions (org_id, project_id);
alter table feedback_theme_decisions enable row level security;
alter table feedback_theme_decisions force row level security;
create policy org_isolation on feedback_theme_decisions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_theme_decisions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_theme_decisions as permissive for select to nexgile_backup using (true);
