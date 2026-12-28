-- ORG-4 (#2056): locks on a project of Studio (apps/platform-api/src/studio/locks/, docs/agents/project-locks.md).
--
-- studio_project_locks: a row for each time that somebody locked a project (`path` is empty), a folder (it ends with a slash) or a file, with
-- the reason, the newest version of that moment, and the time at which it ends by itself (`until`), if any. It holds while `ended_at` is null
-- and `until` is not over; nobody has to do anything when the time comes. Who unlocks writes `ended_at` and `ended_by`. The next lock of the
-- same path writes `ended_at` of one whose time was over, with nobody in `ended_by`. Rows stay for the list of versions, up to a number.
--
-- studio_unlock_asks: who asked to unlock, once for each lock, and in which words. The row of a person hangs on their membership.
--
-- What is locked is kept by the program, in the one place where a version of a project is made (apps/platform-api/src/studio/projects/service.ts):
-- a lock is there against changes by accident, and whoever put it can take it away.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, and
-- project_access (0445): a lock of a project that somebody does not see is not there for them.
-- Expand only: new tables.
create table studio_project_locks (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  path text not null default '' check (length(path) <= 255),
  reason text not null check (length(reason) between 1 and 200),
  version integer not null check (version >= 1),
  locked_by uuid references users(id) on delete set null,
  locked_at timestamptz not null default now(),
  until timestamptz check (until > locked_at),
  ended_at timestamptz check (ended_at >= locked_at),
  ended_by uuid references users(id) on delete set null,
  unique (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create unique index studio_project_locks_open_idx on studio_project_locks (org_id, project_id, path) where ended_at is null;
create index studio_project_locks_project_idx on studio_project_locks (org_id, project_id, locked_at);
create index studio_project_locks_locked_by_idx on studio_project_locks (locked_by) where locked_by is not null;
create index studio_project_locks_ended_by_idx on studio_project_locks (ended_by) where ended_by is not null;

create table studio_unlock_asks (
  org_id uuid not null,
  project_id uuid not null,
  lock_id uuid not null,
  user_id uuid not null,
  words text not null default '' check (length(words) <= 200),
  asked_at timestamptz not null default now(),
  primary key (org_id, lock_id, user_id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, lock_id) references studio_project_locks (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index studio_unlock_asks_project_idx on studio_unlock_asks (org_id, project_id);
create index studio_unlock_asks_user_idx on studio_unlock_asks (org_id, user_id);

do $$
declare t text;
begin
  foreach t in array array['studio_project_locks', 'studio_unlock_asks'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
    execute format('create policy project_access on %I as restrictive for select to nexgile_app using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()))', t);
  end loop;
end $$;
