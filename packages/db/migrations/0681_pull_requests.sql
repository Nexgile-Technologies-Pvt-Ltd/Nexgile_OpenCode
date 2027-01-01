-- PRQ-4 (#2318): the pull requests of the connected repositories, for the list and the page that shows one
-- (docs/cloud/read-pull-requests.md, apps/platform-api/src/pull-requests).
--
-- pull_request_repositories: what is known of a repository as a whole. `wanted_at`: somebody opened the list; `looked_at`: the open ones were read
-- from the Git host; `held_until`: one program reads them at this moment; `not_before`: the host asked for this wait; `problem`: why they could not
-- be read. `is_cut`: there are more open ones than are kept.
--
-- pull_requests: one row for each that is open, or that somebody opened here. It holds what a line of the list shows, never code. `reviewers`: who was
-- asked and what they said, `[{id, login, name, state, isTeam}]` of the host. `is_stale`: an event of the host says
-- that it changed, or only its line in the host's list was read; it is read again. `read_at`: when the host said this.
--
-- pull_request_pages: what the page shows while the host is away: the text, the commits, the checks and the names of the changed files with how much
-- changed, never a line of them.
--
-- pull_request_read_files: the files that a person has read, with a fingerprint of the change: when the change is another one, the file is unread again.
--
-- A closed one goes 30 days after it was closed or last opened here, and one that nobody looked at after 90 (`pull_requests.sweep`), with everything that hangs on it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Expand only.
create table pull_request_repositories (
  org_id uuid not null references organizations (id) on delete cascade,
  repository_id uuid not null,
  wanted_at timestamptz,
  looked_at timestamptz,
  held_until timestamptz,
  not_before timestamptz,
  problem text check (problem in ('away', 'limited', 'refused', 'scope', 'gone')),
  is_cut boolean not null default false,
  primary key (org_id, repository_id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);

create table pull_requests (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  repository_id uuid not null,
  number integer not null check (number > 0),
  title text not null check (char_length(title) <= 1000),
  url text not null check (char_length(url) between 1 and 2048),
  state text not null check (state in ('open', 'draft', 'merged', 'closed')),
  head_ref text not null check (char_length(head_ref) <= 1000),
  base_ref text not null check (char_length(base_ref) <= 1000),
  head_sha text check (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  author_id text check (char_length(author_id) <= 320),
  author_login text check (char_length(author_login) <= 320),
  author_name text check (char_length(author_name) <= 320),
  by_program boolean not null default false,
  checks text not null default 'none' check (checks in ('none', 'pending', 'failing', 'passing')),
  review text not null default 'none' check (review in ('none', 'review_required', 'approved', 'changes_requested')),
  reviewers jsonb not null default '[]' check (jsonb_typeof(reviewers) = 'array'),
  additions integer check (additions >= 0),
  deletions integer check (deletions >= 0),
  files integer check (files >= 0),
  opened_at timestamptz,
  changed_at timestamptz,
  closed_at timestamptz,
  is_stale boolean not null default false,
  read_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, repository_id, number),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  check ((state in ('open', 'draft')) = (closed_at is null))
);
create index pull_requests_open_idx on pull_requests (org_id, changed_at desc, id desc) where closed_at is null;
create index pull_requests_closed_idx on pull_requests (closed_at) where closed_at is not null;

create table pull_request_pages (
  org_id uuid not null references organizations (id) on delete cascade,
  pull_request_id uuid not null,
  head_sha text not null check (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  page jsonb not null check (jsonb_typeof(page) = 'object'),
  files jsonb check (jsonb_typeof(files) = 'object'),
  read_at timestamptz not null,
  primary key (org_id, pull_request_id),
  foreign key (org_id, pull_request_id) references pull_requests (org_id, id) on delete cascade
);

create table pull_request_read_files (
  org_id uuid not null,
  pull_request_id uuid not null,
  user_id uuid not null,
  path text not null check (char_length(path) between 1 and 4096),
  digest text not null check (char_length(digest) between 1 and 64),
  read_at timestamptz not null,
  primary key (org_id, pull_request_id, user_id, path),
  foreign key (org_id, pull_request_id) references pull_requests (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index pull_request_read_files_user_idx on pull_request_read_files (org_id, user_id);

do $$
declare t text;
begin
  foreach t in array array['pull_request_repositories', 'pull_requests', 'pull_request_pages', 'pull_request_read_files'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
