-- STU-11 (#1412): a project of Studio and a folder of the customer's own repository (apps/platform-api/src/studio/git, docs/agents/git.md).
-- Each version is one commit there, and a push that changes the folder is a new version.
--
-- studio_git_links: one row for a connected project. `place` is the state of the branch: the commit up to which Git's folder is taken over,
-- the version that stands there, and `together`, the version up to which one commit has to hold everything, because Git and Studio both
-- changed. `request` is the same for the branch of the open pull request, with its number. `asked` counts what was wanted and `done` what is
-- finished; one job at a time works on a project, for as long as it holds `lease_until`. `problem` is why the two are not in step: a code,
-- names of files, and for places that both changed their values, which are texts of the package. `decision` is what a person chose.
-- `pushed_commit` and `pushed_by`: the last push that the host told of, and the member whose linked account made it.
--
-- studio_git_commits: the commit from which a version was read, with the name of its author as Git has it, and the commit that holds it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes
-- starting with org_id.

create table studio_git_links (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  repository_id uuid not null,
  -- '' is the whole repository. Else a relative path with "/", without "." and "..".
  folder text not null check (length(folder) <= 200 and folder !~ '(^/|\\|//|/$|(^|/)\.{1,2}(/|$)|(^|/)\.git(/|$))'),
  branch text not null check (length(branch) between 1 and 200),
  mode text not null check (mode in ('branch', 'pull_request')),
  connected_by uuid references users(id) on delete set null,
  connected_at timestamptz not null,
  -- { version, commit, together }: `version` 0 when nothing stands there yet.
  place jsonb not null check (jsonb_typeof(place) = 'object'),
  -- { version, commit, together, branch, number, url, open }
  request jsonb check (jsonb_typeof(request) = 'object'),
  -- { total, names }: files in the folder that no package has.
  others jsonb not null default '{"total": 0, "names": []}'::jsonb,
  problem jsonb check (jsonb_typeof(problem) = 'object' and octet_length(problem::text) <= 1048576),
  decision jsonb check (jsonb_typeof(decision) = 'object'),
  decided_by uuid references users(id) on delete set null,
  pushed_commit text check (pushed_commit ~ '^[0-9a-f]{40,64}$'),
  pushed_by uuid references users(id) on delete set null,
  asked integer not null default 1,
  done integer not null default 0,
  lease_id uuid,
  lease_until timestamptz,
  looked_at timestamptz,
  primary key (org_id, project_id),
  -- Two projects never write into one folder.
  unique (org_id, repository_id, branch, folder),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index studio_git_links_connected_by_idx on studio_git_links (connected_by) where connected_by is not null;
create index studio_git_links_decided_by_idx on studio_git_links (decided_by) where decided_by is not null;
create index studio_git_links_pushed_by_idx on studio_git_links (pushed_by) where pushed_by is not null;
alter table studio_git_links enable row level security;
alter table studio_git_links force row level security;
create policy org_isolation on studio_git_links
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_git_links as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_git_links for select to nexgile_backup using (true);

create table studio_git_commits (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  version integer not null check (version between 1 and 5000),
  read_commit text check (read_commit ~ '^[0-9a-f]{40,64}$'),
  read_author text check (length(read_author) <= 200),
  written_commit text check (written_commit ~ '^[0-9a-f]{40,64}$'),
  -- The later version whose commit holds this one too.
  within integer check (within > version),
  primary key (org_id, project_id, version),
  foreign key (org_id, project_id, version) references studio_versions (org_id, project_id, version) on delete cascade
);
alter table studio_git_commits enable row level security;
alter table studio_git_commits force row level security;
create policy org_isolation on studio_git_commits
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_git_commits as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_git_commits for select to nexgile_backup using (true);

-- A guest with a role on a project of Specs reads nothing of Studio (0303, ADR 0028).
create policy guest_limit on studio_git_links as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy guest_limit on studio_git_commits as restrictive for select to nexgile_app using ((select public.guest_open()));
