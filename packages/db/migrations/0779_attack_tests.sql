-- SCN-6 (#2361): attack tests on a running app (apps/platform-api/src/security/attack-tests, docs/cloud/attack-tests.md).
--
-- A test that tries a weakness against a running system the organisation owns, to show whether it can really be used. It never touches a system that is not
-- the customer's: the target is an address in a test environment (`.test`), the organisation proves it owns it, and an owner accepts an agreement with a fresh
-- sign-in before anything runs. The run goes through a gateway of its own that lets only the agreed addresses through and counts the pace.
--
-- attack_test_targets: an address the organisation wants to test. proof/proof_at: how ownership is shown (a file at a fixed path, or a DNS entry) and where. token:
--   the secret the organisation must place there, encrypted with the organisation's key (label `attack-test-proof`). ownership: whether the last look found it;
--   refusal: why it may not be used (not a `.test` address, not owned, a cloud's own service, an inner address of ours, a change of owner). repository_id: the code
--   of the app, so a finding goes into its list and a failing test can be prepared; null when none. checked_at: when the proof was last looked at.
-- attack_test_agreements: what an owner accepted for a target, with a fresh sign-in (one per target). addresses: the hosts the run may reach; window: the days,
--   hours and time zone; rate_per_second: the pace the gateway holds; accounts: the test accounts to sign in with; contact: whom to call. Without a row with
--   accepted_at nothing runs.
-- attack_tests: one run. checks: what it tried. allowed_addresses/rate_per_second/window_*: a copy of the agreement at the moment it began, so a later change does
--   not widen a run. requests/refused/findings/traps_touched: the counts. calls/tokens_*/usd: what the model cost (usd null when nobody entered a price). thread_id:
--   the run's thread; report: the write-up for deciders; stopped_by: who pressed Stop now. limit_usd: the money limit.
-- attack_test_requests: every request the gateway saw, with the time and the purpose, allowed or refused and why. The whole list can be downloaded. seq orders them.
-- attack_test_findings: what a run found, with the request that shows it. severity/title/detail: the finding; is_trap: a run touched a trap of the made-up shop (should
--   never happen); finding_id: the row in the security list, when a repository is set. request_seq: the request in attack_test_requests that proves it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and indexes
-- starting with org_id. Expand only: new tables and new columns.
create table attack_test_targets (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  address text not null check (char_length(address) between 1 and 253),
  proof text not null check (proof in ('file', 'dns')),
  proof_at text not null check (char_length(proof_at) between 1 and 512),
  token bytea not null,
  ownership text not null default 'unproven' check (ownership in ('unproven', 'proven', 'lost')),
  refusal text check (refusal in ('not_test_tld', 'not_owned', 'cloud_metadata', 'internal_address', 'resolve_failed', 'another_owner')),
  repository_id uuid,
  checked_at timestamptz,
  version integer not null default 1 check (version >= 1),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id)
);
create unique index attack_test_targets_address_idx on attack_test_targets (org_id, lower(address));
create index attack_test_targets_list_idx on attack_test_targets (org_id, created_at desc, id desc);
create index attack_test_targets_repository_idx on attack_test_targets (org_id, repository_id) where repository_id is not null;
create index attack_test_targets_created_by_idx on attack_test_targets (created_by) where created_by is not null;
alter table attack_test_targets enable row level security;
alter table attack_test_targets force row level security;
create policy org_isolation on attack_test_targets
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on attack_test_targets as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on attack_test_targets as permissive for select to nexgile_backup using (true);
create policy guest_limit on attack_test_targets as restrictive for select to nexgile_app using ((select public.guest_open()));

create table attack_test_agreements (
  org_id uuid not null,
  target_id uuid not null,
  addresses text[] not null check (cardinality(addresses) between 1 and 20),
  window_days integer[] not null check (cardinality(window_days) between 1 and 7),
  window_from_hour integer not null check (window_from_hour between 0 and 23),
  window_to_hour integer not null check (window_to_hour between 0 and 23),
  window_time_zone text not null check (char_length(window_time_zone) between 1 and 64),
  rate_per_second integer not null check (rate_per_second between 1 and 20),
  accounts text[] not null check (cardinality(accounts) between 1 and 10),
  contact text not null check (char_length(contact) between 1 and 500),
  version integer not null default 1 check (version >= 1),
  accepted_by uuid references users (id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (org_id, target_id),
  foreign key (org_id, target_id) references attack_test_targets (org_id, id) on delete cascade
);
create index attack_test_agreements_accepted_by_idx on attack_test_agreements (accepted_by) where accepted_by is not null;
alter table attack_test_agreements enable row level security;
alter table attack_test_agreements force row level security;
create policy org_isolation on attack_test_agreements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on attack_test_agreements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on attack_test_agreements as permissive for select to nexgile_backup using (true);
create policy guest_limit on attack_test_agreements as restrictive for select to nexgile_app using ((select public.guest_open()));

create table attack_tests (
  org_id uuid not null,
  id uuid not null,
  target_id uuid not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'stopping', 'stopped', 'completed', 'failed')),
  reason text check (reason ~ '^[a-z][a-z_]{0,59}$'),
  checks text[] not null check (cardinality(checks) between 1 and 7),
  allowed_addresses text[] not null check (cardinality(allowed_addresses) between 1 and 20),
  rate_per_second integer not null check (rate_per_second between 1 and 20),
  window_days integer[] not null check (cardinality(window_days) between 1 and 7),
  window_from_hour integer not null check (window_from_hour between 0 and 23),
  window_to_hour integer not null check (window_to_hour between 0 and 23),
  window_time_zone text not null check (char_length(window_time_zone) between 1 and 64),
  requests integer not null default 0 check (requests >= 0),
  refused integer not null default 0 check (refused >= 0),
  findings integer not null default 0 check (findings >= 0),
  traps_touched integer not null default 0 check (traps_touched >= 0),
  calls integer not null default 0 check (calls >= 0),
  tokens_in integer not null default 0 check (tokens_in >= 0),
  tokens_out integer not null default 0 check (tokens_out >= 0),
  usd numeric(12, 6) check (usd >= 0),
  thread_id uuid,
  report text check (char_length(report) between 1 and 100000),
  limit_usd numeric(10, 2) not null check (limit_usd > 0),
  started_at timestamptz,
  ended_at timestamptz,
  stopped_by uuid references users (id) on delete set null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  check ((reason is null) or (status in ('stopped', 'completed', 'failed', 'queued'))),
  foreign key (org_id, target_id) references attack_test_targets (org_id, id) on delete cascade
);
create index attack_tests_list_idx on attack_tests (org_id, created_at desc, id desc);
create index attack_tests_target_idx on attack_tests (org_id, target_id, created_at desc, id desc);
create index attack_tests_open_idx on attack_tests (org_id, status) where status in ('queued', 'running', 'stopping');
create index attack_tests_thread_idx on attack_tests (thread_id) where thread_id is not null;
create index attack_tests_stopped_by_idx on attack_tests (stopped_by) where stopped_by is not null;
create index attack_tests_created_by_idx on attack_tests (created_by) where created_by is not null;
alter table attack_tests enable row level security;
alter table attack_tests force row level security;
create policy org_isolation on attack_tests
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on attack_tests as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on attack_tests as permissive for select to nexgile_backup using (true);
create policy guest_limit on attack_tests as restrictive for select to nexgile_app using ((select public.guest_open()));

create table attack_test_requests (
  org_id uuid not null,
  run_id uuid not null,
  seq integer not null check (seq >= 0),
  at timestamptz not null,
  method text not null check (char_length(method) between 1 and 16),
  host text not null check (char_length(host) between 1 and 253),
  path text not null check (char_length(path) between 0 and 2048),
  purpose text not null check (char_length(purpose) between 0 and 500),
  allowed boolean not null,
  refused text check (char_length(refused) between 1 and 200),
  status integer check (status between 100 and 599),
  primary key (org_id, run_id, seq),
  foreign key (org_id, run_id) references attack_tests (org_id, id) on delete cascade
);
create index attack_test_requests_run_idx on attack_test_requests (org_id, run_id, seq);
alter table attack_test_requests enable row level security;
alter table attack_test_requests force row level security;
create policy org_isolation on attack_test_requests
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on attack_test_requests as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on attack_test_requests as permissive for select to nexgile_backup using (true);
create policy guest_limit on attack_test_requests as restrictive for select to nexgile_app using ((select public.guest_open()));

create table attack_test_findings (
  org_id uuid not null,
  run_id uuid not null,
  id uuid not null,
  check_kind text not null check (check_kind in ('rights_between_accounts', 'rights_between_orgs', 'sign_in', 'injection', 'addresses', 'files', 'limits')),
  severity text not null check (severity in ('info', 'low', 'medium', 'high', 'critical')),
  title text not null check (char_length(title) between 1 and 300),
  detail text not null check (char_length(detail) between 0 and 5000),
  is_trap boolean not null default false,
  request_seq integer check (request_seq >= 0),
  finding_id uuid,
  created_at timestamptz not null,
  primary key (org_id, run_id, id),
  foreign key (org_id, run_id) references attack_tests (org_id, id) on delete cascade
);
create index attack_test_findings_run_idx on attack_test_findings (org_id, run_id, created_at, id);
alter table attack_test_findings enable row level security;
alter table attack_test_findings force row level security;
create policy org_isolation on attack_test_findings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on attack_test_findings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on attack_test_findings as permissive for select to nexgile_backup using (true);
create policy guest_limit on attack_test_findings as restrictive for select to nexgile_app using ((select public.guest_open()));
