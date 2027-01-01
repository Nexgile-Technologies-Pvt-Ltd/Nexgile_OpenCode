-- DOR-9 (#2314): a command in a comment of any pull request (apps/platform-api/src/cowork/commands, docs/cloud/pull-request-commands.md).
--
-- cowork_threads.onto_base: its commits go onto `base_branch`, the branch of an open pull request that it was asked to work on, and not into a pull request
--   of its own; only the platform sets it, after the code host said that nothing protects the branch. landed_commit: the newest of them that the branch has.
--
-- comment_command_repositories: what owners and admins set for a repository (no row: commands are on, with the budget of any thread from outside, and only
--   for people whose account is linked). budget_usd: what one command may cost. acts_for: the person for whom a command works whose writer may push to the
--   repository there, and is nobody whom the organisation knows.
--
-- comment_commands: one row for a comment that was taken as a command, by the number that the code host gave it: `talk`, below the pull request; `line`,
--   beside its code; `review`, the text of a review. A host may count its comments for each pull request. The same comment told twice has one row, one thread
--   and one answer. conversation: the first comment of the one it stands in. thread_id: what it started. answer_id: our answer there, which changes with the thread; shown: a digest of what it says now.
--   Neither the words of the comment nor who wrote it is stored: they are asked of the code host.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, indexes starting
-- with org_id. Everything goes with its repository. Expand only: the version before reads and writes cowork_threads as before.
alter table cowork_threads add column onto_base boolean not null default false;
alter table cowork_threads add column landed_commit text check (landed_commit ~ '^[0-9a-f]{40}([0-9a-f]{24})?$');

create table comment_command_repositories (
  org_id uuid not null,
  repository_id uuid not null,
  is_on boolean not null default true,
  budget_usd numeric(10, 2) check (budget_usd > 0),
  acts_for uuid references users (id) on delete set null,
  version integer not null default 1 check (version >= 1),
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, repository_id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index comment_command_repositories_acts_for_idx on comment_command_repositories (acts_for) where acts_for is not null;
create index comment_command_repositories_changed_by_idx on comment_command_repositories (changed_by) where changed_by is not null;
alter table comment_command_repositories enable row level security;
alter table comment_command_repositories force row level security;
create policy org_isolation on comment_command_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on comment_command_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on comment_command_repositories as permissive for select to nexgile_backup using (true);
create policy guest_limit on comment_command_repositories as restrictive for select to nexgile_app using ((select public.guest_open()));

create table comment_commands (
  id uuid primary key,
  org_id uuid not null,
  repository_id uuid not null,
  pr_number integer not null check (pr_number >= 1),
  place text not null check (place in ('talk', 'line', 'review')),
  comment_id bigint not null check (comment_id >= 1),
  conversation bigint check (conversation >= 1),
  command text not null check (command in ('task', 'review', 'drift', 'stop', 'help')),
  thread_id uuid,
  answer_id bigint check (answer_id >= 1),
  shown text check (char_length(shown) between 1 and 100),
  created_at timestamptz not null,
  unique (org_id, repository_id, pr_number, place, comment_id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete cascade
);
create index comment_commands_thread_idx on comment_commands (org_id, thread_id) where thread_id is not null;
create index comment_commands_created_idx on comment_commands (created_at);
alter table comment_commands enable row level security;
alter table comment_commands force row level security;
create policy org_isolation on comment_commands
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on comment_commands as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on comment_commands as permissive for select to nexgile_backup using (true);
create policy guest_limit on comment_commands as restrictive for select to nexgile_app using ((select public.guest_open()));
