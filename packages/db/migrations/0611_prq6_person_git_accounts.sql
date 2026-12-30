-- PRQ-6 (#2320): commits and pull requests in the person's name, when an organisation chose that
-- (apps/platform-api/src/modules/git/person/, docs/security/person-git-tokens.md).
--
-- 1. `org_git_settings.commit_identity`: whose name stands on what the agents commit: the bot's (`bot`, the default, as
--    before), the bot's with the person beside it (`bot_with_person`), or the person's (`person`).
--    `commit_identity_required`: no pull request in another name than the person's.
-- 2. `user_git_identities.display_name` and `.commit_email`: the name and the address that GitHub shows for the account, as
--    they were when it was linked. Null for accounts that were linked before.
-- 3. `person_git_accounts`: a person's account at one Git server for one organisation. `tokens_encrypted`: their access there,
--    encrypted with the organisation's key; null unless the organisation chose `person`. `state`: `identity` (name and address
--    only), `valid`, `ended` (the server took the access back, and the person links again) or `sso` (the organisation at the
--    server wants its own sign-in first). `renewing_until`: one request renews the access now and others wait for it, since a
--    renewal token works once.
-- 4. `person_git_sign_ins`: sign-ins that a person began and did not come back from yet. Of the state in the address only the
--    SHA-256 is kept, and the row goes when the person comes back, or after a day.
-- 5. `git_person_apps`: the OAuth application with which people sign in at a GitLab, Azure DevOps or Bitbucket, which an Admin
--    of the organisation registered there. GitHub needs none: its App does that.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- keys starting with org_id. A person's rows go with their membership. Expand only: new columns with a constant default or none,
-- and three new tables.
alter table org_git_settings
  add column commit_identity text not null default 'bot' check (commit_identity in ('bot', 'bot_with_person', 'person')),
  add column commit_identity_required boolean not null default false;

alter table user_git_identities
  add column display_name text check (length(display_name) between 1 and 200),
  add column commit_email text check (length(commit_email) between 3 and 320);

create table person_git_accounts (
  org_id uuid not null,
  id uuid not null,
  user_id uuid not null,
  provider text not null check (provider in ('github', 'gitlab', 'azure_devops', 'bitbucket')),
  base_url text not null check (length(base_url) between 8 and 500),
  host_user_id text not null check (length(host_user_id) between 1 and 200),
  login text not null check (length(login) between 1 and 320),
  display_name text not null check (length(display_name) between 1 and 200),
  commit_email text not null check (length(commit_email) between 3 and 320),
  state text not null check (state in ('identity', 'valid', 'ended', 'sso')),
  tokens_encrypted bytea,
  renews_until timestamptz,
  renewing_until timestamptz,
  linked_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, user_id, base_url),
  unique (org_id, base_url, host_user_id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  check ((state in ('valid', 'sso')) = (tokens_encrypted is not null))
);
alter table person_git_accounts enable row level security;
alter table person_git_accounts force row level security;
create policy org_isolation on person_git_accounts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on person_git_accounts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on person_git_accounts as permissive for select to nexgile_backup using (true);
-- a person's own, across their organisations, for the export of their data (outside of an organisation's transaction only)
create policy person_reads on person_git_accounts for select
  using (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid);

create table person_git_sign_ins (
  org_id uuid not null,
  id uuid not null,
  state_hash bytea not null check (octet_length(state_hash) = 32),
  user_id uuid not null,
  provider text not null check (provider in ('github', 'gitlab', 'azure_devops', 'bitbucket')),
  base_url text not null check (length(base_url) between 8 and 500),
  verifier_encrypted bytea not null,
  expires_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, state_hash),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index person_git_sign_ins_user_idx on person_git_sign_ins (org_id, user_id);
alter table person_git_sign_ins enable row level security;
alter table person_git_sign_ins force row level security;
create policy org_isolation on person_git_sign_ins
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on person_git_sign_ins as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on person_git_sign_ins as permissive for select to nexgile_backup using (true);

create table git_person_apps (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  provider text not null check (provider in ('gitlab', 'azure_devops', 'bitbucket')),
  base_url text not null check (length(base_url) between 8 and 500),
  tenant text check (length(tenant) between 1 and 200),
  client_id text not null check (length(client_id) between 1 and 300),
  client_secret_encrypted bytea not null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, base_url)
);
alter table git_person_apps enable row level security;
alter table git_person_apps force row level security;
create policy org_isolation on git_person_apps
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on git_person_apps as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on git_person_apps as permissive for select to nexgile_backup using (true);
