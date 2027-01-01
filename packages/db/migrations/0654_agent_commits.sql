-- PRQ-6 (#2320): the last commits of an organisation's agents with whose name stands on each, for Settings, Git
-- (apps/platform-api/src/modules/git/person/commits.ts, docs/security/person-git-tokens.md).
--
-- `agent_commits`: a commit that a workspace said was made in one of its chats and pushed. `named_as`: the person's name
-- (`user_id`), our bot's, or our bot's with the person (`user_id`) beside it; `why`: why it is our bot's although the organisation
-- asked for the person. `title`: what the chat was called then. Written only while the organisation has names of people; a row stays
-- 90 days, and an organisation has at most 1,000 (`git.person_accounts.sweep`).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- keys starting with org_id. Expand only: one new table.
create table agent_commits (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  repository_id uuid not null,
  sha text not null check (sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  session_id text not null check (length(session_id) between 1 and 200),
  title text check (length(title) between 1 and 200),
  named_as text not null check (named_as in ('person', 'bot', 'bot_with_person')),
  user_id uuid references users (id) on delete set null,
  why text check (why in ('no_person', 'schedule', 'event', 'service', 'several', 'not_linked', 'away', 'no_sign_in')),
  committed_at timestamptz not null,
  created_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, repository_id, sha),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index agent_commits_newest_idx on agent_commits (org_id, committed_at desc, id desc);
create index agent_commits_workspace_idx on agent_commits (workspace_id);
create index agent_commits_user_idx on agent_commits (user_id) where user_id is not null;
create index agent_commits_age_idx on agent_commits (committed_at);
alter table agent_commits enable row level security;
alter table agent_commits force row level security;
create policy org_isolation on agent_commits
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on agent_commits as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on agent_commits as permissive for select to nexgile_backup using (true);
-- a person's own, across their organisations, for the export of their data (outside of an organisation's transaction only)
create policy person_reads on agent_commits for select
  using (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid);
