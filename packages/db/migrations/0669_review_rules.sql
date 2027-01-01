-- PRQ-2 (#2316): rules, limits and numbers of the automatic review (apps/platform-api/src/review, docs/cloud/automatic-review.md).
--
-- review_repositories: which pull requests of the repository are reviewed (drafts too; only into these branches, only by or not by these accounts of the
-- code host; empty: all), which files never, from which severity on something is written, the language of the comments (null: that of the pull request),
-- whether the check may hold a merge back, and what the reviews may cost in US dollars for one pull request, a UTC day and a UTC month (null: the
-- service's own limit for a pull request, none for a day and a month). version goes up with each change, so that two people who change it are told.
--
-- pull_request_reviews: from_fork: a stranger may have written it, so what is closed there teaches nothing about others. rules: the files with rules that
-- it was given, `{branch, commit, files: [{path, state}]}`. limited_by: which limit said what it may cost. is_over: the pull request is closed, so nobody has
-- to make up for a review that was left out.
--
-- pull_request_review_findings: kind: two to four words for this kind of mistake, by which answers are counted. rule, rule_path: the line of a file with
-- rules that it breaks.
--
-- review_workspaces: which repository a workspace of reviews was for. It stays when the workspace is gone: the cost of a repository is what its
-- workspaces used, as Usage and plan counts it.
--
-- review_rules: what stood in the files REVIEW.md of a branch when they were read last: `[{path, state, text}]`. folders: the folders in which a file was
-- looked for, null: in all.
--
-- review_kinds: a kind of finding that people closed three times as no problem: it is not written any more. state: `proposed` (a line for REVIEW.md is
-- offered), `later` (nobody wants the line now), `asked` (a person had it put into a pull request), `again` (a person wants it written again; answers from
-- before `since` do not count).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, indexes
-- starting with org_id. Everything goes with its repository. Expand only.
alter table review_repositories
  add column drafts boolean not null default false,
  add column branches text[] not null default '{}' check (cardinality(branches) <= 50 and octet_length(array_to_string(branches, ' ')) <= 20000),
  add column authors text[] not null default '{}' check (cardinality(authors) <= 100 and octet_length(array_to_string(authors, ' ')) <= 20000),
  add column authors_not text[] not null default '{}' check (cardinality(authors_not) <= 100 and octet_length(array_to_string(authors_not, ' ')) <= 20000),
  add column paths_not text[] not null default '{}' check (cardinality(paths_not) <= 100 and octet_length(array_to_string(paths_not, ' ')) <= 40000),
  add column strictness text not null default 'note' check (strictness in ('must', 'should', 'note')),
  add column language text check (language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$'),
  add column holds_merge boolean not null default true,
  add column limit_pr_usd numeric(10, 2) check (limit_pr_usd > 0),
  add column limit_day_usd numeric(10, 2) check (limit_day_usd > 0),
  add column limit_month_usd numeric(10, 2) check (limit_month_usd > 0),
  add column version integer not null default 0 check (version >= 0);

alter table pull_request_reviews
  add column from_fork boolean not null default false,
  add column rules jsonb check (jsonb_typeof(rules) = 'object' and octet_length(rules::text) <= 262144),
  add column limited_by text check (limited_by in ('pull_request', 'day', 'month')),
  add column is_over boolean not null default false;

alter table pull_request_review_findings
  add column kind text check (char_length(kind) between 1 and 80),
  add column rule text check (char_length(rule) between 1 and 500),
  add column rule_path text check (char_length(rule_path) between 1 and 1000);

create table review_workspaces (
  org_id uuid not null,
  workspace_id uuid not null,
  repository_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (org_id, workspace_id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index review_workspaces_repository_idx on review_workspaces (org_id, repository_id);
insert into review_workspaces (org_id, workspace_id, repository_id)
  select distinct on (org_id, workspace_id) org_id, workspace_id, repository_id from pull_request_reviews where workspace_id is not null order by org_id, workspace_id, created_at;

create table review_rules (
  org_id uuid not null,
  repository_id uuid not null,
  branch text not null check (char_length(branch) between 1 and 255),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  files jsonb not null check (jsonb_typeof(files) = 'array' and octet_length(files::text) <= 8388608),
  folders text[],
  read_at timestamptz not null default now(),
  primary key (org_id, repository_id, branch),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);

create table review_kinds (
  org_id uuid not null,
  repository_id uuid not null,
  kind text not null check (char_length(kind) between 1 and 80),
  state text not null check (state in ('proposed', 'later', 'asked', 'again')),
  since timestamptz,
  line text check (char_length(line) between 1 and 500),
  pr_number integer check (pr_number >= 1),
  pr_url text check (char_length(pr_url) <= 2048),
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (org_id, repository_id, kind),
  check ((state = 'again') = (since is not null)),
  check ((pr_number is null) = (pr_url is null)),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index review_kinds_person_idx on review_kinds (decided_by) where decided_by is not null;

alter table review_workspaces enable row level security;
alter table review_workspaces force row level security;
create policy org_isolation on review_workspaces
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on review_workspaces as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on review_workspaces as permissive for select to nexgile_backup using (true);
create policy guest_limit on review_workspaces as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table review_rules enable row level security;
alter table review_rules force row level security;
create policy org_isolation on review_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on review_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on review_rules as permissive for select to nexgile_backup using (true);
create policy guest_limit on review_rules as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table review_kinds enable row level security;
alter table review_kinds force row level security;
create policy org_isolation on review_kinds
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on review_kinds as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on review_kinds as permissive for select to nexgile_backup using (true);
create policy guest_limit on review_kinds as restrictive for select to nexgile_app using ((select public.guest_open()));
