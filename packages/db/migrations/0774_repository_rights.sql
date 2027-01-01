-- CTL-5 (#2385): what each person may do with a repository at its Git host (docs/cloud/repository-rights.md).
--
-- org_git_settings.repositories_by: `list`, every member sees the repositories that the organisation chose, as before; `person`, each one sees what
-- their own account may read at the host.
--
-- repository_rights: whether one person may read one repository, as the host said. asked_at: when this one was asked for, or first came in the list. No
-- row: nothing was said of it. Whether they may push is asked before each push, and not kept.
-- repository_rights_looks: one row for each person and Git server. asked_at: when the host last answered with the whole list of what they may read; a row
-- of repository_rights holds since the later of both times, so a list that says the same again writes one row and not thousands. account: the
-- person's id there, whose rights these are. tried_at, problem: the last question and why it had no answer (`not_linked`, `ended` and `sso`: what is
-- missing of their account; `no_sign_in`: people cannot sign in there from here; `away`).
--
-- workspace_access_held: the place of somebody in a workspace while they may not read one of its repositories. The row is taken out of workspace_access,
-- which every question about a workspace reads, and goes back there as it was when they may read all again. why: as `problem` above, or `no_access`, at the Git server of `provider` and
-- `base_url`.
-- workspace_repository_allowances: a person whom an owner let into a workspace by name, although they may not read this one of its repositories.
--
-- repository_readers on repositories: a transaction that reads for a person (`app.repository_reader`, `forRepositoriesOf` in packages/db/src/reader.ts) sees
-- the repositories that they may read, where the organisation chose that, and no other one in any statement. What was said after `app.repository_since` holds.
-- One that an owner allowed them in a workspace is seen too: its name was given to them, and what may be done with it is asked by each door.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. All of it goes
-- with the membership, the repository and the workspace. Expand only: new tables and a column with its default, which the release before does not name.
alter table org_git_settings add column repositories_by text not null default 'list' check (repositories_by in ('list', 'person'));

create table repository_rights (
  org_id uuid not null,
  user_id uuid not null,
  repository_id uuid not null,
  base_url text not null check (length(base_url) between 8 and 500),
  can_read boolean not null,
  asked_at timestamptz not null,
  primary key (org_id, user_id, repository_id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index repository_rights_repository_idx on repository_rights (org_id, repository_id);

create table repository_rights_looks (
  org_id uuid not null,
  user_id uuid not null,
  base_url text not null check (length(base_url) between 8 and 500),
  account text check (length(account) between 1 and 200),
  asked_at timestamptz,
  tried_at timestamptz not null,
  problem text check (problem in ('not_linked', 'ended', 'sso', 'no_sign_in', 'away')),
  primary key (org_id, user_id, base_url),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);

create table workspace_access_held (
  org_id uuid not null,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  added_by uuid,
  created_at timestamptz not null,
  held_at timestamptz not null,
  why text not null check (why in ('no_access', 'not_linked', 'ended', 'sso', 'no_sign_in', 'away')),
  provider text not null check (length(provider) between 1 and 40),
  base_url text not null check (length(base_url) between 8 and 500),
  primary key (org_id, workspace_id, user_id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index workspace_access_held_person_idx on workspace_access_held (org_id, user_id);
create index workspace_access_held_workspace_idx on workspace_access_held (workspace_id);

create table workspace_repository_allowances (
  org_id uuid not null,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid not null,
  repository_id uuid not null,
  allowed_by uuid,
  allowed_at timestamptz not null,
  primary key (org_id, workspace_id, user_id, repository_id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index workspace_repository_allowances_workspace_idx on workspace_repository_allowances (workspace_id);
create index workspace_repository_allowances_user_idx on workspace_repository_allowances (org_id, user_id);
create index workspace_repository_allowances_repository_idx on workspace_repository_allowances (org_id, repository_id);

alter table repository_rights enable row level security;
alter table repository_rights force row level security;
create policy org_isolation on repository_rights
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on repository_rights as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on repository_rights as permissive for select to nexgile_backup using (true);
create policy guest_limit on repository_rights as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table repository_rights_looks enable row level security;
alter table repository_rights_looks force row level security;
create policy org_isolation on repository_rights_looks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on repository_rights_looks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on repository_rights_looks as permissive for select to nexgile_backup using (true);
create policy guest_limit on repository_rights_looks as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table workspace_access_held enable row level security;
alter table workspace_access_held force row level security;
create policy org_isolation on workspace_access_held
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on workspace_access_held as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on workspace_access_held as permissive for select to nexgile_backup using (true);
create policy guest_limit on workspace_access_held as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table workspace_repository_allowances enable row level security;
alter table workspace_repository_allowances force row level security;
create policy org_isolation on workspace_repository_allowances
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on workspace_repository_allowances as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on workspace_repository_allowances as permissive for select to nexgile_backup using (true);
create policy guest_limit on workspace_repository_allowances as restrictive for select to nexgile_app using ((select public.guest_open()));

-- The person for whom the transaction reads, where their organisation goes by the rights of each person; else null.
create function repository_reader() returns uuid
language sql stable parallel safe set search_path = pg_catalog, public cost 1 as $$
  select nullif(current_setting('app.repository_reader', true), '')::uuid
  where nullif(current_setting('app.repository_reader', true), '') is not null and exists (
    select 1 from public.org_git_settings s where s.org_id = nullif(current_setting('app.org_id', true), '')::uuid and s.repositories_by = 'person')
$$;

create policy repository_readers on repositories as restrictive for select to nexgile_app using (
  (select public.repository_reader()) is null or not private or provider = 'import'
  or exists (
    select 1 from public.repository_rights x
    left join public.repository_rights_looks l on l.org_id = x.org_id and l.user_id = x.user_id and l.base_url = x.base_url
    where x.org_id = repositories.org_id and x.user_id = (select public.repository_reader()) and x.repository_id = repositories.id and x.can_read
      and greatest(x.asked_at, l.asked_at) > nullif(current_setting('app.repository_since', true), '')::timestamptz)
  or exists (
    select 1 from public.workspace_repository_allowances w
    where w.org_id = repositories.org_id and w.user_id = (select public.repository_reader()) and w.repository_id = repositories.id));
