-- STU-8 (#1409): releases of Studio's projects (apps/platform-api/src/studio/releases, docs/agents/studio-releases.md). A release is a
-- version of a package that was tested, that a second person approved, and that is signed with the organisation's key.
--
-- studio_signing_keys: the keys (Ed25519) that sign the organisation's releases. One of them signs now; the others were replaced and stay,
-- because what they have signed stays signed. private_key_encrypted: the private key, encrypted with the organisation's key; null for a key
-- that stays with the customer, who signs elsewhere and brings the signature. No export and no answer holds this column.
--
-- studio_release_settings: what an organisation decides about its releases. report_days: a test report counts for at most so many days.
--
-- studio_test_reports: the reports of the tests of a version (docs/agents/test-report.md), as the bytes that go into the release. digest: the
-- digest of the files that the report is about. source, order_id: a file that a person added, or a connected Runtime that ran the tests.
--
-- studio_releases: a request for a release and what became of it. digest: the files that were asked for, approved and signed. A change of
-- the project after that is found by comparing it. for_tests: without a second person and without a report, which a Runtime takes only in an
-- area that its own settings mark as one for tests. statement: the envelope of what is signed, made with the approval; the signature comes
-- into it. signed_with: the key.
--
-- studio_release_files: the signed file of a release, apart from its row, so that a list never reads it.
--
-- A project cannot be deleted while a release of it is published. What was taken back outlives its project, without the file and the report,
-- so that a Runtime that was away for months still hears of it, and nobody gives the number to other files.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- keys starting with org_id. Expand only.
create table studio_signing_keys (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  public_key text not null check (length(public_key) between 1 and 1000),
  key_id text not null check (key_id ~ '^[0-9a-f]{64}$'),
  private_key_encrypted bytea check (octet_length(private_key_encrypted) <= 4096),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  replaced_at timestamptz,
  primary key (org_id, id)
);
create unique index studio_signing_keys_now on studio_signing_keys (org_id) where replaced_at is null;
create unique index studio_signing_keys_key_id on studio_signing_keys (org_id, key_id);
alter table studio_signing_keys enable row level security;
alter table studio_signing_keys force row level security;
create policy org_isolation on studio_signing_keys
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_signing_keys as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_signing_keys as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_signing_keys as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_release_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  report_days integer check (report_days between 1 and 3650)
);
alter table studio_release_settings enable row level security;
alter table studio_release_settings force row level security;
create policy org_isolation on studio_release_settings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_release_settings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_release_settings as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_release_settings as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_test_reports (
  id uuid not null,
  org_id uuid not null,
  project_id uuid not null,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  source text not null check (source in ('file', 'runtime')),
  order_id uuid,
  report bytea not null check (octet_length(report) between 2 and 10485760),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  check (order_id is null or source = 'runtime')
);
create index studio_test_reports_project on studio_test_reports (org_id, project_id, id desc);
alter table studio_test_reports enable row level security;
alter table studio_test_reports force row level security;
create policy org_isolation on studio_test_reports
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_test_reports as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_test_reports as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_test_reports as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_releases (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid,
  project_version integer not null check (project_version between 1 and 5000),
  package text not null check (package ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  version text not null check (length(version) between 5 and 300),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  for_tests boolean not null default false,
  state text not null check (state in ('asked', 'approved', 'published', 'taken_back', 'refused', 'withdrawn')),
  -- the release that was compared with
  before_id uuid,
  report_id uuid,
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz not null,
  asked_words text not null check (length(asked_words) between 1 and 2000),
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  reviewed_words text check (length(reviewed_words) between 1 and 2000),
  statement bytea check (octet_length(statement) <= 65536),
  signed_with uuid,
  published_by uuid references users(id) on delete set null,
  published_at timestamptz,
  file_digest text check (file_digest ~ '^[0-9a-f]{64}$'),
  file_bytes integer check (file_bytes >= 1),
  taken_back_by uuid references users(id) on delete set null,
  taken_back_at timestamptz,
  taken_back_words text check (length(taken_back_words) between 1 and 2000),
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete set null (project_id),
  foreign key (org_id, signed_with) references studio_signing_keys (org_id, id),
  foreign key (org_id, report_id) references studio_test_reports (org_id, id) on delete set null (report_id),
  foreign key (org_id, before_id) references studio_releases (org_id, id) on delete set null (before_id),
  check ((reviewed_at is null) = (reviewed_words is null)),
  -- a second person said yes to everything that is not only for tests
  check (for_tests or state in ('asked', 'withdrawn') or reviewed_at is not null),
  check (for_tests or state not in ('approved', 'published') or report_id is not null),
  check (project_id is not null or state = 'taken_back'),
  check (state not in ('approved', 'published', 'taken_back') or statement is not null),
  check ((state in ('published', 'taken_back')) = (published_at is not null and signed_with is not null and file_digest is not null and file_bytes is not null)),
  check ((state = 'taken_back') = (taken_back_at is not null and taken_back_words is not null))
);
create unique index studio_releases_open on studio_releases (org_id, project_id, for_tests) where state in ('asked', 'approved');
-- A number stands for one set of files: the service compares the digest. A second release with the same number is the one after tests.
create unique index studio_releases_number on studio_releases (org_id, package, version, for_tests) where state in ('published', 'taken_back');
create index studio_releases_project on studio_releases (org_id, project_id, id desc);
alter table studio_releases enable row level security;
alter table studio_releases force row level security;
create policy org_isolation on studio_releases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_releases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_releases as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_releases as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_release_files (
  org_id uuid not null,
  release_id uuid not null,
  archive bytea not null,
  primary key (org_id, release_id),
  foreign key (org_id, release_id) references studio_releases (org_id, id) on delete cascade
);
alter table studio_release_files enable row level security;
alter table studio_release_files force row level security;
create policy org_isolation on studio_release_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_release_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_release_files as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_release_files as restrictive for select to nexgile_app using ((select public.guest_open()));
