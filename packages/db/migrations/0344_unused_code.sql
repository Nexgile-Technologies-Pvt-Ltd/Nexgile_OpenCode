-- DBR-8 (#1019): code that is probably never used (apps/platform-api/src/specs/unused-code, docs/specs/unused-code.md).
--
-- usage_lists: what production called in a period, as a person imported it. entries: [[name, file or null, calls], …]; an address
-- has no value in it, and a name that looks like personal data was not taken over. The file itself is not kept.
--
-- unused_code_looks: what the last look at a repository's code graph found, one row for each connection. found: what nothing in the
-- code uses; startable: routes, jobs, programs and routines that a list can name; named: what no code calls, but whose name stands
-- somewhere. said: {list id: {matched, calls: [calls of found and startable by position; 0 not seen, -1 nothing said]}}.
--
-- unused_code_kept: pieces of code that a person put back into the runs, by file, container ('' for none) and name.
--
-- recovery_runs.with_unused: files with nothing but probably unused code are planned too.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- indexes starting with org_id. area_limit (SGN-7): nobody with a role on a part of the project only reads them. Expand only.
create table usage_lists (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  kind text not null check (kind in ('routes', 'programs', 'routines', 'coverage')),
  format text not null check (format in ('table', 'lcov', 'cobertura', 'jacoco')),
  first_day date not null,
  last_day date not null,
  entries jsonb not null check (jsonb_typeof(entries) = 'array'),
  entry_count integer not null check (entry_count >= 1),
  seen_count integer not null check (seen_count between 0 and entry_count),
  imported_by uuid references users (id) on delete set null,
  imported_at timestamptz not null,
  check (first_day <= last_day),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index usage_lists_project_idx on usage_lists (org_id, project_id, imported_at desc);
create index usage_lists_imported_by_idx on usage_lists (imported_by) where imported_by is not null;

create table unused_code_looks (
  connection_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  files integer not null check (files >= 0),
  cut boolean not null,
  found jsonb not null check (jsonb_typeof(found) = 'array'),
  found_total integer not null check (found_total >= 0),
  startable jsonb not null check (jsonb_typeof(startable) = 'array'),
  startable_total integer not null check (startable_total >= 0),
  named jsonb not null check (jsonb_typeof(named) = 'array'),
  named_total integer not null check (named_total >= 0),
  said jsonb not null default '{}' check (jsonb_typeof(said) = 'object'),
  looked_by uuid references users (id) on delete set null,
  looked_at timestamptz not null,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index unused_code_looks_project_idx on unused_code_looks (org_id, project_id);
create index unused_code_looks_connection_idx on unused_code_looks (org_id, connection_id);
create index unused_code_looks_looked_by_idx on unused_code_looks (looked_by) where looked_by is not null;

create table unused_code_kept (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  connection_id uuid not null,
  file text not null check (char_length(file) between 1 and 1024),
  container text not null check (char_length(container) <= 500),
  name text not null check (char_length(name) between 1 and 500),
  kept_by uuid references users (id) on delete set null,
  kept_at timestamptz not null,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references spec_project_repositories (org_id, id) on delete cascade
);
create unique index unused_code_kept_once_idx on unused_code_kept (org_id, connection_id, md5(file), md5(container), md5(name));
create index unused_code_kept_project_idx on unused_code_kept (org_id, project_id);
create index unused_code_kept_kept_by_idx on unused_code_kept (kept_by) where kept_by is not null;

do $$
declare
  t text;
begin
  foreach t in array array['usage_lists', 'unused_code_looks', 'unused_code_kept'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]))', t);
  end loop;
end
$$;

alter table recovery_runs add column with_unused boolean not null default false;
