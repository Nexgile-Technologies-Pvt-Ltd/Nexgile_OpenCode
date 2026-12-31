-- WIS-3 (#2365): the wiki of a repository, which keeps itself up to date (docs/cloud/repository-wiki.md, apps/platform-api/src/wiki).
--
-- repository_wikis: one row for each repository that has a wiki, with what people set for it. `pace`: how often its pages are written again at most.
-- `monthly_usd`: the most that the model may cost for it in a month (UTC). `left_out`: patterns in the syntax of .gitignore. `file`: what the file
-- `.nexgile/wiki.yaml` of the repository said last, and its mistakes in words. `commit_sha`: the commit that the pages were compared with last. `files`:
-- the paths of that commit with the first letters of their blobs, as one gzip member, so that a new file is known as one. `unread`: how many files the
-- pages say nothing of, and in which folders. `next_at`: when it is looked at again. `update_*`: the last run after a push. `pr_*`: the pull request that
-- brings the pages into the repository as Markdown files, with the paths that it wrote; `pr_busy_until`: somebody makes it at this moment. `is_automatic`: nobody asked for it, the repository was just connected. `written_for`: a
-- fingerprint of whom the pages were written for, in which language and of what; another one means that they are written again, page by page.
--
-- repository_wiki_pages, repository_wiki_sections: the pages and their parts. `body` is the text, with the lines that show a sentence behind it as
-- `[[src/pay.ts:18-44]]`, and `lines` names each of them once with its blob and a fingerprint; the code itself is never kept. `by_hand`: a person wrote
-- the part, and no run writes over it. `is_removed`: a person took it away, and no run writes it again. `look_*` and `offer*`: the code beside such a part
-- changed at that commit, and what the agent would write in its place.
--
-- repository_wiki_runs: each time that pages are written. `plan`: which ones, so that a run whose program was killed goes on. `cost_usd` is what the
-- model cost; `reserved_usd` is set aside before each question and counts until its answer is there, so that the limits of a month hold also when a
-- program is killed. `go_on_at`: a running one is held by one program until then, which moves it on while it works; a waiting one goes on then. The runs
-- stay when a wiki is deleted: what was spent this month was spent.
--
-- org_wiki_settings: for the whole organisation. `automatic_from`: only repositories that were connected after it get a wiki by themselves.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Expand only.
create table repository_wikis (
  org_id uuid not null references organizations (id) on delete cascade,
  repository_id uuid not null,
  is_on boolean not null default true,
  is_automatic boolean not null default false,
  pace text not null default 'hour' check (pace in ('push', 'hour', 'day', 'week')),
  monthly_usd numeric(10, 2) not null default 20 check (monthly_usd between 0.5 and 10000),
  audience text not null default '' check (char_length(audience) <= 120),
  language text not null default 'en' check (char_length(language) between 2 and 35),
  left_out text[] not null default '{}' check (cardinality(left_out) <= 50),
  model text check (char_length(model) between 1 and 200),
  version integer not null default 1 check (version > 0),
  file jsonb check (jsonb_typeof(file) = 'object'),
  folder text check (char_length(folder) between 1 and 250),
  commit_sha text check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  checked_at timestamptz,
  written_for text check (char_length(written_for) between 1 and 64),
  files bytea,
  unread jsonb check (jsonb_typeof(unread) = 'object'),
  next_at timestamptz,
  update_pages integer check (update_pages >= 0),
  update_of integer check (update_of >= 0),
  update_at timestamptz,
  pr_number integer check (pr_number > 0),
  pr_url text check (char_length(pr_url) between 1 and 2048),
  pr_branch text check (char_length(pr_branch) between 1 and 255),
  pr_state text check (pr_state in ('open', 'merged', 'closed')),
  pr_commit text check (pr_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  pr_files text[] not null default '{}' check (cardinality(pr_files) <= 1100),
  pr_busy_until timestamptz,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, repository_id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  check ((commit_sha is null) = (checked_at is null)),
  check ((update_pages is null) = (update_of is null) and (update_pages is null) = (update_at is null)),
  check ((pr_number is null) = (pr_url is null) and (pr_number is null) = (pr_branch is null) and (pr_number is null) = (pr_state is null) and (pr_number is null) = (pr_commit is null))
);
create index repository_wikis_due_idx on repository_wikis (next_at) where next_at is not null and is_on;
create index repository_wikis_created_by_idx on repository_wikis (created_by) where created_by is not null;

create table repository_wiki_pages (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  repository_id uuid not null,
  slug text not null check (char_length(slug) between 1 and 120),
  parent text check (char_length(parent) between 1 and 120),
  kind text not null check (kind in ('overview', 'parts', 'area', 'setup', 'flows', 'flow', 'data', 'interfaces', 'tasks', 'own')),
  title text not null check (char_length(title) between 1 and 200),
  about text not null default '' check (char_length(about) <= 1000),
  position integer not null check (position >= 0),
  files text[] not null default '{}' check (cardinality(files) <= 100),
  commit_sha text not null check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  checked_at timestamptz not null,
  written_at timestamptz not null,
  written_for text not null check (char_length(written_for) between 1 and 64),
  version integer not null default 1 check (version > 0),
  unique (org_id, id),
  unique (org_id, repository_id, slug),
  foreign key (org_id, repository_id) references repository_wikis (org_id, repository_id) on delete cascade
);

create table repository_wiki_sections (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  page_id uuid not null,
  position integer not null check (position >= 0),
  heading text not null check (char_length(heading) <= 200),
  body text not null check (char_length(body) <= 200000),
  lines jsonb not null default '[]' check (jsonb_typeof(lines) = 'array'),
  by_hand boolean not null default false,
  written_by uuid references users (id) on delete set null,
  written_at timestamptz not null,
  is_removed boolean not null default false,
  look_commit text check (look_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  look_at timestamptz,
  offer text check (char_length(offer) <= 200000),
  offer_lines jsonb check (jsonb_typeof(offer_lines) = 'array'),
  foreign key (org_id, page_id) references repository_wiki_pages (org_id, id) on delete cascade,
  check (by_hand or (written_by is null and not is_removed and look_commit is null)),
  check ((look_commit is null) = (look_at is null) and (offer is null) = (offer_lines is null) and (offer is null or look_commit is not null))
);
create index repository_wiki_sections_page_idx on repository_wiki_sections (org_id, page_id, position);
create index repository_wiki_sections_written_by_idx on repository_wiki_sections (written_by) where written_by is not null;

create table repository_wiki_runs (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  repository_id uuid not null,
  kind text not null check (kind in ('first', 'update', 'all')),
  state text not null default 'waiting' check (state in ('waiting', 'running', 'done', 'partly', 'failed', 'stopped')),
  problem text check (char_length(problem) between 1 and 40),
  commit_sha text check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  plan jsonb check (jsonb_typeof(plan) = 'object'),
  pages integer check (pages >= 0),
  written integer not null default 0 check (written >= 0),
  model text check (char_length(model) between 1 and 200),
  calls integer not null default 0 check (calls >= 0),
  tokens_in bigint not null default 0 check (tokens_in >= 0),
  tokens_out bigint not null default 0 check (tokens_out >= 0),
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  reserved_usd numeric(12, 6) not null default 0 check (reserved_usd >= 0),
  is_stop_asked boolean not null default false,
  failures integer not null default 0 check (failures >= 0),
  go_on_at timestamptz not null default now(),
  requested_by uuid references users (id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  check ((state in ('waiting', 'running')) = (ended_at is null))
);
-- one at a time, whoever asks and from wherever
create unique index repository_wiki_runs_open_idx on repository_wiki_runs (org_id, repository_id) where state in ('waiting', 'running');
create index repository_wiki_runs_go_on_idx on repository_wiki_runs (go_on_at) where state in ('waiting', 'running');
create index repository_wiki_runs_repository_idx on repository_wiki_runs (org_id, repository_id, started_at desc);
create index repository_wiki_runs_month_idx on repository_wiki_runs (org_id, started_at);
create index repository_wiki_runs_requested_by_idx on repository_wiki_runs (requested_by) where requested_by is not null;

create table org_wiki_settings (
  org_id uuid primary key references organizations (id) on delete cascade,
  is_automatic boolean not null default true,
  automatic_from timestamptz not null default now(),
  monthly_usd numeric(10, 2) not null default 100 check (monthly_usd between 0.5 and 10000),
  version integer not null default 0 check (version >= 0),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index org_wiki_settings_updated_by_idx on org_wiki_settings (updated_by) where updated_by is not null;

do $$
declare
  t text;
begin
  foreach t in array array['repository_wikis', 'repository_wiki_pages', 'repository_wiki_sections', 'repository_wiki_runs', 'org_wiki_settings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end
$$;
