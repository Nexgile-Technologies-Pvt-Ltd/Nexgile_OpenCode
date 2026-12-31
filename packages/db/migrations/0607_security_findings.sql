-- SCN-1 (#2356): one list of what is weak in the code of an organisation, whoever found it (apps/platform-api/src/security/findings,
-- docs/cloud/security-findings.md).
--
-- security_findings: one weakness in one repository. area: security, or what the other searches look for. kind: what it is, the same word for every source
-- (packages/shared/src/security-scan/weakness-kinds.ts); cwe: its numbers. title, description, steps (how somebody gets in), proposal, code (the lines, with
-- the number of the first one): words about it and a few lines, with every secret cut down to its first signs. told_by: the source whose words these are.
-- print_exact, print_anchor, print_context: hashes of its code, by which it is known again when lines move or a file gets another name.
-- dependency, advisories: for a package with a known weakness, instead of a print. group_key: what is alike, across repositories.
-- state: where it stands; open_state: what it is again when it comes back; state_reason, state_by, state_at: who said so and why.
-- accepted_until: the last day on which it is accepted; accepted_ends_at: the moment after that day, where the person lives.
-- is_severity_set: a person said how bad it is, so no source changes it.
--
-- security_finding_places: which source sees it on which branch, and where. gone_at: it was looked at there again, and it is not there any more.
-- security_finding_events: its history. security_takes: each time a source brought what it found. security_settings: what an organisation chose.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and
-- indexes starting with org_id. Expand only: new tables.
create table security_findings (
  org_id uuid not null,
  id uuid not null,
  repository_id uuid not null,
  area text not null check (area ~ '^[a-z][a-z0-9_]{0,39}$'),
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,59}$'),
  cwe integer[] not null default '{}' check (cardinality(cwe) <= 10),
  severity text not null check (severity in ('critical', 'high', 'medium', 'low')),
  severity_rank smallint not null generated always as (case severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end) stored,
  is_severity_set boolean not null default false,
  confidence text not null check (confidence in ('sure', 'likely', 'unsure')),
  title text not null check (char_length(title) between 1 and 300),
  description text check (char_length(description) between 1 and 8000),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array' and octet_length(steps::text) <= 40000),
  proposal text check (char_length(proposal) between 1 and 8000),
  told_by text not null check (char_length(told_by) between 1 and 140),
  path text check (char_length(path) between 1 and 1024),
  start_line integer check (start_line >= 1),
  end_line integer check (end_line >= start_line),
  code jsonb check (jsonb_typeof(code) = 'object' and octet_length(code::text) <= 40000),
  print_exact text check (print_exact ~ '^[0-9a-f]{32}$'),
  print_anchor integer[] not null default '{}' check (cardinality(print_anchor) <= 400),
  print_context integer[] not null default '{}' check (cardinality(print_context) <= 400),
  dependency jsonb check (jsonb_typeof(dependency) = 'object' and octet_length(dependency::text) <= 4000),
  advisories text[] not null default '{}' check (cardinality(advisories) <= 20),
  group_key text not null check (char_length(group_key) between 1 and 400),
  state text not null check (state in ('new', 'confirmed', 'in_repair', 'repaired', 'not_a_problem', 'accepted')),
  open_state text not null default 'new' check (open_state in ('new', 'confirmed')),
  is_open boolean not null generated always as (state in ('new', 'confirmed', 'in_repair')) stored,
  state_reason text check (char_length(state_reason) between 1 and 2000),
  state_by uuid references users (id) on delete set null,
  state_at timestamptz not null,
  accepted_until date,
  accepted_ends_at timestamptz,
  assignee_id uuid references users (id) on delete set null,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  opened_at timestamptz not null,
  closed_at timestamptz,
  version integer not null default 1 check (version >= 1),
  changed_at timestamptz not null,
  primary key (org_id, id),
  check ((state = 'accepted') = (accepted_until is not null)),
  check ((accepted_until is null) = (accepted_ends_at is null)),
  check ((state = 'repaired') = (closed_at is not null)),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index security_findings_list on security_findings (org_id, severity_rank, opened_at desc, id desc);
create index security_findings_repository on security_findings (org_id, repository_id, area);
create index security_findings_group on security_findings (org_id, group_key);
create index security_findings_accepted on security_findings (org_id, accepted_ends_at) where state = 'accepted';
create index security_findings_state_by on security_findings (state_by) where state_by is not null;
create index security_findings_assignee on security_findings (assignee_id) where assignee_id is not null;
alter table security_findings enable row level security;
alter table security_findings force row level security;
create policy org_isolation on security_findings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_findings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_findings as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_findings as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_finding_places (
  org_id uuid not null,
  finding_id uuid not null,
  source_kind text not null check (source_kind in ('own_scan', 'review', 'scanner', 'advisory', 'attack_test', 'agent', 'person')),
  source_name text not null check (char_length(source_name) between 1 and 100),
  branch text not null check (char_length(branch) between 1 and 255),
  source_ref text check (char_length(source_ref) between 1 and 100),
  source_key text check (char_length(source_key) between 1 and 500),
  source_rule text check (char_length(source_rule) between 1 and 300),
  source_url text check (char_length(source_url) between 1 and 2048),
  severity text not null check (severity in ('critical', 'high', 'medium', 'low')),
  path text check (char_length(path) between 1 and 1024),
  start_line integer check (start_line >= 1),
  end_line integer check (end_line >= start_line),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{7,64}$'),
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  gone_at timestamptz,
  gone_why text check (gone_why in ('scan', 'merged', 'branch', 'taken_out')),
  primary key (org_id, finding_id, source_kind, source_name, branch),
  check ((gone_at is null) = (gone_why is null)),
  foreign key (org_id, finding_id) references security_findings (org_id, id) on delete cascade
);
create index security_finding_places_source on security_finding_places (org_id, source_kind, source_name, branch) where gone_at is null;
alter table security_finding_places enable row level security;
alter table security_finding_places force row level security;
create policy org_isolation on security_finding_places
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_finding_places as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_finding_places as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_finding_places as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_finding_events (
  org_id uuid not null,
  id uuid not null,
  finding_id uuid not null,
  at timestamptz not null,
  what text not null check (what in ('opened', 'seen_by', 'moved', 'state', 'severity', 'assignee', 'repair')),
  from_state text check (char_length(from_state) between 1 and 40),
  to_state text check (char_length(to_state) between 1 and 40),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 8000),
  reason text check (char_length(reason) between 1 and 2000),
  by_user uuid references users (id) on delete set null,
  primary key (org_id, id),
  foreign key (org_id, finding_id) references security_findings (org_id, id) on delete cascade
);
create index security_finding_events_finding on security_finding_events (org_id, finding_id, at desc, id desc);
create index security_finding_events_states on security_finding_events (org_id, at) where what = 'state';
create index security_finding_events_by_user on security_finding_events (by_user) where by_user is not null;
alter table security_finding_events enable row level security;
alter table security_finding_events force row level security;
create policy org_isolation on security_finding_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_finding_events as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_finding_events as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_finding_events as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_takes (
  org_id uuid not null,
  id uuid not null,
  repository_id uuid not null,
  source_kind text not null check (source_kind in ('own_scan', 'review', 'scanner', 'advisory', 'attack_test', 'agent', 'person')),
  source_name text not null check (char_length(source_name) between 1 and 100),
  branch text not null check (char_length(branch) between 1 and 255),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{7,64}$'),
  is_whole boolean not null,
  found integer not null check (found >= 0),
  added integer not null check (added >= 0),
  back integer not null check (back >= 0),
  gone integer not null check (gone >= 0),
  seen_at timestamptz not null,
  taken_at timestamptz not null,
  taken_by uuid references users (id) on delete set null,
  primary key (org_id, id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index security_takes_repository on security_takes (org_id, repository_id, taken_at desc);
create index security_takes_taken_by on security_takes (taken_by) where taken_by is not null;
alter table security_takes enable row level security;
alter table security_takes force row level security;
create policy org_isolation on security_takes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_takes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_takes as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_takes as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_settings (
  org_id uuid primary key references organizations (id) on delete cascade,
  accept_needs_admin boolean not null default false,
  tell_from text not null default 'high' check (tell_from in ('critical', 'high', 'medium', 'low', 'nothing')),
  version integer not null default 1 check (version >= 1),
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null
);
create index security_settings_changed_by on security_settings (changed_by) where changed_by is not null;
alter table security_settings enable row level security;
alter table security_settings force row level security;
create policy org_isolation on security_settings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_settings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_settings as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_settings as restrictive for select to nexgile_app using ((select public.guest_open()));
