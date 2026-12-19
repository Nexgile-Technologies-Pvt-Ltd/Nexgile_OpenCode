-- #793 (TST-4 follow-up, ADR 0016 option (c)): the test agent's test accounts, set up in a project's settings
-- (apps/platform-api/src/testing/test-accounts.ts).
--
-- spec_test_account_approvals: a project admin approved the content of the `.nexgile/browser.json` the project's agent
-- workspace reads, which stands for the approval a person gives in their own workspace. One row per project: the
-- sha256 of the parsed file the admin reviewed (`computeBrowserProjectDigest`), who approved it and when. The runner
-- treats the file as approved only while its digest is this one, so a changed file is not approved until approved
-- again; taking the approval back deletes the row.
--
-- spec_test_account_secrets: the `secret:<key>` values of the file's accounts, which the agent workspace's browser types
-- and the agent never sees. Write-only: the API answers keys and times, never a value. Each value is encrypted with the
-- organisation's data key (PLT-09's `encryptForOrg`, label `spec-test-account`, the row id in the associated data, so a
-- ciphertext copied to another row or organisation fails to decrypt). Keys follow the cloud's rule for test accounts
-- (RUN-18): 1 to 100 letters, digits, `.`, `-` and `_`; a value is at most 4 KiB of UTF-8, which AES-GCM keeps the
-- same length.
--
-- A deleted project takes its rows (`cascade`); a deleted person leaves them (`set null`). Tenant convention: org_id,
-- row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, keys starting
-- with org_id. Expand only: two new tables that nothing before this release reads.
create table spec_test_account_approvals (
  org_id uuid not null,
  project_id uuid not null,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  approved_by uuid references users(id) on delete set null,
  approved_at timestamptz not null,
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table spec_test_account_approvals enable row level security;
alter table spec_test_account_approvals force row level security;
create policy org_isolation on spec_test_account_approvals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_test_account_approvals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_test_account_approvals as permissive for select to nexgile_backup using (true);

create table spec_test_account_secrets (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  key text not null check (key ~ '^[A-Za-z0-9._-]{1,100}$'),
  ciphertext bytea not null check (length(ciphertext) between 1 and 4096),
  iv bytea not null check (length(iv) = 12),
  tag bytea not null check (length(tag) = 16),
  key_version int not null check (key_version >= 1),
  set_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, project_id, key),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table spec_test_account_secrets enable row level security;
alter table spec_test_account_secrets force row level security;
create policy org_isolation on spec_test_account_secrets
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_test_account_secrets as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_test_account_secrets as permissive for select to nexgile_backup using (true);
