-- BRN-4 (#715): agents read only the repositories the asking person can open on the Git host, when an organisation
-- turns that on (apps/platform-api/src/modules/git/person-access.ts, docs/specs/ask-the-agent.md "Whose access the
-- agent reads with").
--
-- 1. `user_git_identities`: the GitHub account a person linked (Account settings, "Git accounts"), with the GitHub App's
--    own user authorization. Only GitHub's numeric user id and login are kept: never a token (the user token proves
--    the account once and is dropped). It belongs to the person across organisations, as `user_identities` does, so it
--    is global (GLOBAL_TABLES.md) with row-level security on `user_id = app.user_id`. A GitHub account is linked to one
--    person at a time (`unique (provider, host_user_id)`, enforced across rows the policy hides).
-- 2. `user_git_link_attempts`: one row per link started: the SHA-256 of 32 random bytes of state, single use, 15
--    minutes. Global and per person for the same reason; a new attempt deletes the person's expired ones.
-- 3. `org_git_settings`: the organisation's setting "Agents read only repositories the person can open on the Git
--    host" (`agent_reads_person_access`), off by default (no row is off). Tenant convention.
-- 4. `workspaces.spec_access_key`: while the setting is on, a person who may not read every repository of a spec
--    project runs the project agent in an agent workspace that holds only the repositories they may read, shared with
--    everyone who may read exactly those (the key is the SHA-256, in hex, of the sorted repository ids). Null is the
--    project's own agent workspace, as before. Expand only: a nullable column nothing before this release reads, and a
--    check added `not valid` and validated. Its partial index, and the one of `spec_agent_chat_messages.workspace_id`
--    below, are built concurrently in 0149_brn4_indexes.sql (no transaction).
create table user_git_identities (
  user_id uuid not null references users (id) on delete cascade,
  provider text not null check (provider in ('github')),
  host_user_id bigint not null check (host_user_id > 0),
  login text not null check (length(login) between 1 and 100),
  linked_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider),
  unique (provider, host_user_id)
);
alter table user_git_identities enable row level security;
alter table user_git_identities force row level security;
create policy user_isolation on user_git_identities
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy platform_roles on user_git_identities as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on user_git_identities as permissive for select to nexgile_backup using (true);

create table user_git_link_attempts (
  state_hash bytea primary key check (length(state_hash) = 32),
  user_id uuid not null references users (id) on delete cascade,
  provider text not null check (provider in ('github')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  check (expires_at > created_at)
);
create index user_git_link_attempts_user_idx on user_git_link_attempts (user_id, created_at desc);
alter table user_git_link_attempts enable row level security;
alter table user_git_link_attempts force row level security;
create policy user_isolation on user_git_link_attempts
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy platform_roles on user_git_link_attempts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on user_git_link_attempts as permissive for select to nexgile_backup using (true);

create table org_git_settings (
  org_id uuid primary key references organizations (id) on delete cascade,
  agent_reads_person_access boolean not null default false,
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table org_git_settings enable row level security;
alter table org_git_settings force row level security;
create policy org_isolation on org_git_settings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on org_git_settings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on org_git_settings as permissive for select to nexgile_backup using (true);

alter table workspaces add column spec_access_key text;
alter table workspaces add constraint workspaces_spec_access_key_check
  check (spec_access_key is null or (kind = 'specs_agent' and spec_access_key ~ '^[0-9a-f]{64}$')) not valid;
alter table workspaces validate constraint workspaces_spec_access_key_check;

-- The agent workspace a chat answer ran on (the project's, or one of the above), so that a stop, a steer and the web
-- tools reach that runner; and the project's repositories the answer did not read for the person (its note: at most
-- the 5 repositories an agent workspace holds, as `{id, fullName, reason}`).
alter table spec_agent_chat_messages add column workspace_id uuid references workspaces (id) on delete set null;
alter table spec_agent_chat_messages add column repositories_not_read jsonb;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_repositories_not_read_check
  check (repositories_not_read is null or (jsonb_typeof(repositories_not_read) = 'array' and jsonb_array_length(repositories_not_read) <= 20)) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_repositories_not_read_check;
