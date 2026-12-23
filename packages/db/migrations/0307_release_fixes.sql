-- RPO-14: fixes made on a release branch, and whether the default branch has them too
-- (apps/platform-api/src/specs/release-fixes, docs/specs/release-fixes.md).
--
-- release_branches: a branch that an automation of the project watches, or did. head_commit: the commit the last look at it
-- was at; the next one starts there. gone_at: when the host said that the branch was deleted; nothing is watched until it
-- is pushed again.
--
-- release_fixes: one row for each change, however many pushes and release branches it is on (change_key: a hash of the lines
-- that went and came, without the lines around them). branch: the one it was found on first; also_on: others. places: the
-- places of the change, each with its path, its line and hashes of its lines, never the code; a push to the default branch
-- is compared with them. answer: not on the default branch (missing), or that cannot be told (unclear); a change that is
-- there has no row. main_commit: the commit of the default branch the answer is for. outcome: why it is closed: on_main (it
-- is there since on_main_commit), taken_back (gone from its release branch) or not_needed (closed_by, close_reason).
-- told_at: when the project's admins were told.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies (a fix belongs to no part of a project), indexes starting with org_id. Expand only.
create table release_branches (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  repository_id uuid not null,
  branch text not null check (length(branch) between 1 and 255),
  head_commit text check (head_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  seen_at timestamptz not null,
  gone_at timestamptz,
  primary key (org_id, repository_id, branch),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index release_branches_project_idx on release_branches (org_id, project_id);

create table release_fixes (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  repository_id uuid not null,
  branch text not null check (length(branch) between 1 and 255),
  also_on text[] not null default '{}' check (cardinality(also_on) <= 5),
  commit_sha text not null check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  change_key text not null check (change_key ~ '^[0-9a-f]{64}$'),
  places jsonb not null check (jsonb_typeof(places) = 'array' and octet_length(places::text) <= 524288),
  answer text not null check (answer in ('missing', 'unclear')),
  main_commit text not null check (main_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  found_at timestamptz not null,
  told_at timestamptz,
  work_item_id uuid,
  outcome text check (outcome in ('on_main', 'taken_back', 'not_needed')),
  on_main_commit text check (on_main_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  closed_at timestamptz,
  closed_by uuid references users(id) on delete set null,
  close_reason text check (char_length(close_reason) between 1 and 500),
  check ((closed_at is null) = (outcome is null)),
  check ((outcome is not distinct from 'not_needed') = (close_reason is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade,
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete set null (work_item_id)
);
create unique index release_fixes_change_key on release_fixes (org_id, repository_id, change_key);
create index release_fixes_project_idx on release_fixes (org_id, project_id, closed_at);
create index release_fixes_work_item_idx on release_fixes (org_id, work_item_id) where work_item_id is not null;
create index release_fixes_closed_by_idx on release_fixes (closed_by) where closed_by is not null;

do $$
declare
  t text;
begin
  foreach t in array array['release_branches', 'release_fixes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy org_isolation on %I
      using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]))', t);
  end loop;
end $$;
