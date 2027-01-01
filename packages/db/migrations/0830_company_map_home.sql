-- USE-9 (#2473): a repository of the organisation as the home of the company map (docs/cloud/company-map-as-code.md, "A repository as the home of the map").
-- A change of a file there waits as a draft, and what people approve on the page becomes a pull request (apps/platform-api/src/company-map/files/home).
--
-- company_map_homes: one row, when the organisation has chosen one. commit_id: the commit of the branch up to which the files have come in, and came_at when. changes: the number of the last write of
--   the map (company_maps.changes) that the last look knew. next_at: when it is looked at again; asked_at: when somebody, or a push, asked for it. One program at a time works on it, for as long as it
--   holds lease_until; began_at is when it began. problem: why nothing goes on: {"code", "since", "said", "commit", "retryAt", "total", "mistakes": [{"file", "line", "column", "field", "message"}]}.
--   request: the pull request that the platform opened: {"state", "branch", "commit", "before", "files": {path: blob}, "number", "url", "wants": digest of what it says, "entries", "isTakenOver"}. Without
--   "commit", one with these files is in the making after "before": a program that goes on after another one stopped looks for it first.
-- company_map_home_files: what each file of the folder said at commit_id: its blob in Git, the entry that it is, and the digest of that entry. No words of it stand here. area: what the head of the
--   files says about the entry. sent: the digests that the platform itself wrote into a pull request, so that merging it is not taken for a change by somebody.
--
-- company_map_entries.beside: changes wait beside what counts (from a repository, a file, a token, the drafting agent or a project), so the entry is among those to decide. For each of them what it rests
--   on by itself: {"own": the sources, as in `own`, "names": the entries, as in `names`}. Whoever may see one of them is told that there is one. What it says stands in `about`. The changes that wait
--   already are told to whoever may ask every source, until somebody writes on the entry: no source has the key `*`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: new tables and a column that the release before this one does not know.
create table company_map_homes (
  org_id uuid primary key references organizations (id) on delete cascade,
  repository_id uuid not null,
  branch text not null check (char_length(branch) between 1 and 200),
  -- '' is the whole repository. Else a relative path with "/", without "." and "..".
  folder text not null check (char_length(folder) <= 200 and folder !~ '(^/|\\|//|/$|(^|/)\.{1,2}(/|$)|(^|/)\.git(/|$))'),
  chosen_by uuid references users (id) on delete set null,
  chosen_at timestamptz not null,
  commit_id text check (commit_id ~ '^[0-9a-f]{40,64}$'),
  came_at timestamptz,
  changes bigint not null default -1,
  next_at timestamptz not null,
  asked_at timestamptz not null,
  began_at timestamptz,
  looked_at timestamptz,
  lease_id uuid,
  lease_until timestamptz,
  problem json check (json_typeof(problem) = 'object' and octet_length(problem::text) <= 1048576),
  request json check (json_typeof(request) = 'object'),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index company_map_homes_repository_idx on company_map_homes (org_id, repository_id);
create index company_map_homes_chosen_by_idx on company_map_homes (chosen_by) where chosen_by is not null;

create table company_map_home_files (
  org_id uuid not null references company_map_homes (org_id) on delete cascade,
  path text collate "C" not null check (char_length(path) between 1 and 1000),
  blob text not null check (blob ~ '^[0-9a-f]{40,64}$'),
  -- Null: the head of the files.
  kind text check (kind in ('object', 'link', 'number', 'read', 'rule', 'action', 'example', 'thing', 'word', 'match')),
  entry_id text collate "C" check (char_length(entry_id) between 1 and 64),
  digest text check (digest ~ '^sha256:[0-9a-f]{64}$'),
  area text check (char_length(area) between 1 and 120),
  sent text[] not null default '{}' check (cardinality(sent) <= 20),
  primary key (org_id, path),
  check ((kind is null) = (entry_id is null) and (kind is null) = (digest is null))
);
create unique index company_map_home_files_entry_idx on company_map_home_files (org_id, kind, entry_id) where kind is not null;

do $$
declare t text;
begin
  foreach t in array array['company_map_homes', 'company_map_home_files'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;

alter table company_map_entries add column beside jsonb check (jsonb_typeof(beside) = 'array');
update company_map_entries set beside = '[{"own": ["*"], "names": []}]' where state <> 'removed' and json_typeof(about -> 'proposals') = 'array' and json_array_length(about -> 'proposals') > 0;
