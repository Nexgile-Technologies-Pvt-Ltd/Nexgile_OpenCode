-- PRQ-1 (#2315): the automatic review of pull requests (apps/platform-api/src/review, docs/cloud/automatic-review.md).
--
-- workspaces.kind `review_agent`: the workspace in which one repository's pull requests are read. It holds that repository alone, no secret and
-- no list of addresses, and nobody connects to it.
--
-- review_repositories: for which repositories an owner or admin switched the review on (no row: off), and whether pull requests from forks are read too.
--
-- pull_request_reviews: one row for a pull request and a commit. step: what is done next (`look`: an agent reads the change; `check`: another one
-- tries to disprove what it found; `write`: the host gets it). holder, held_until: which copy of the service works on it, and until when nobody
-- else takes it over. taken_over: how often a copy of the service that worked on it was gone. waits_until: before that nobody takes it, because the code host
-- or the runner is away. asked: how often an agent was asked anew, a part of the number under which its runner knows the question. work: what one step leaves for the next, gone when the review ends. marks: digests of the changed lines that were read, for each file, from which the next review of the
-- pull request knows what is new. not_read: files that were left out, each with why. counts: `{ must, should, note, solved, dropped, files, filesRead, lines, moreFiles }`.
-- check_run_id, comment_id: what stands on the host. host_error: why the last write there failed for good.
--
-- pull_request_review_findings: what the agents found, one row for a mistake however many commits it lives through. side, line, start_line: where the comment
-- stands (null: not in the difference, so only the summary names it). code: the lines that it is about. anchor: a digest of file and lines, the same after a
-- commit that only moves them. written: where the host shows it. status: `closed` once a person said that it is none; it is never written again.
--
-- Neither the title and the text of a pull request nor who wrote it is stored. What was found quotes the code, without keys and passwords. Tenant convention: org_id,
-- row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, indexes starting with org_id. Everything goes with its
-- repository. Expand only.
alter table workspaces drop constraint workspaces_kind_check;
alter table workspaces add constraint workspaces_kind_check check (kind in ('interactive', 'specs_agent', 'studio_agent', 'review_agent')) not valid;
alter table workspaces validate constraint workspaces_kind_check;

create table review_repositories (
  org_id uuid not null,
  repository_id uuid not null,
  is_on boolean not null,
  forks boolean not null default false,
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null default now(),
  primary key (org_id, repository_id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index review_repositories_person_idx on review_repositories (changed_by) where changed_by is not null;
alter table review_repositories enable row level security;
alter table review_repositories force row level security;
create policy org_isolation on review_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on review_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on review_repositories as permissive for select to nexgile_backup using (true);
create policy guest_limit on review_repositories as restrictive for select to nexgile_app using ((select public.guest_open()));

create table pull_request_reviews (
  id uuid primary key,
  org_id uuid not null,
  repository_id uuid not null,
  pr_number integer not null check (pr_number >= 1),
  head_sha text not null check (head_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  base_ref text not null check (length(base_ref) between 1 and 255),
  is_private boolean not null,
  trigger text not null check (trigger in ('host', 'again', 'person')),
  requested_by uuid references users (id) on delete set null,
  status text not null check (status in ('queued', 'running', 'completed', 'failed', 'canceled', 'skipped')),
  step text not null default 'look' check (step in ('look', 'check', 'write')),
  reason text check (reason ~ '^[a-z][a-z_]{0,59}$'),
  tries smallint not null default 0 check (tries between 0 and 100),
  asked smallint not null default 0 check (asked between 0 and 1000),
  taken_over smallint not null default 0 check (taken_over between 0 and 1000),
  holder uuid,
  held_until timestamptz,
  waits_until timestamptz,
  workspace_id uuid references workspaces (id) on delete set null,
  work jsonb check (jsonb_typeof(work) = 'object' and octet_length(work::text) <= 2097152),
  marks jsonb check (jsonb_typeof(marks) = 'object' and octet_length(marks::text) <= 4194304),
  not_read jsonb check (jsonb_typeof(not_read) = 'array' and octet_length(not_read::text) <= 1048576),
  summary text check (char_length(summary) <= 1000),
  counts jsonb check (jsonb_typeof(counts) = 'object' and octet_length(counts::text) <= 2048),
  check_run_id bigint check (check_run_id >= 1),
  comment_id bigint check (comment_id >= 1),
  host_error text check (host_error in ('access_lost', 'unavailable')),
  model text check (length(model) <= 200),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cost_usd numeric(10, 4) not null default 0 check (cost_usd >= 0),
  max_cost_usd numeric(10, 4) not null check (max_cost_usd > 0),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  reported_at timestamptz,
  check ((status in ('queued', 'running')) = (finished_at is null)),
  check ((holder is null) = (held_until is null)),
  unique (org_id, id),
  unique (org_id, repository_id, pr_number, head_sha),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index pull_request_reviews_pr_idx on pull_request_reviews (org_id, repository_id, pr_number, created_at desc);
create index pull_request_reviews_open_idx on pull_request_reviews (org_id, status) where finished_at is null;
create index pull_request_reviews_finished_idx on pull_request_reviews (org_id, finished_at);
create index pull_request_reviews_workspace_idx on pull_request_reviews (workspace_id) where workspace_id is not null;
create index pull_request_reviews_person_idx on pull_request_reviews (requested_by) where requested_by is not null;
alter table pull_request_reviews enable row level security;
alter table pull_request_reviews force row level security;
create policy org_isolation on pull_request_reviews
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on pull_request_reviews as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on pull_request_reviews as permissive for select to nexgile_backup using (true);
create policy guest_limit on pull_request_reviews as restrictive for select to nexgile_app using ((select public.guest_open()));

create table pull_request_review_findings (
  id uuid primary key,
  org_id uuid not null,
  repository_id uuid not null,
  pr_number integer not null check (pr_number >= 1),
  review_id uuid not null,
  path text not null check (char_length(path) between 1 and 1000),
  side text check (side in ('new', 'old')),
  line integer check (line >= 1),
  start_line integer check (start_line >= 1 and start_line < line),
  said_line integer not null check (said_line >= 1),
  code text not null check (char_length(code) <= 2000),
  anchor text not null check (anchor ~ '^[A-Za-z0-9_-]{16}$'),
  severity text not null check (severity in ('must', 'should', 'note')),
  category text not null check (category in ('correctness', 'security', 'data', 'concurrency', 'errors', 'performance', 'tests', 'clarity')),
  certainty text not null check (certainty in ('sure', 'likely', 'unsure')),
  title text not null check (char_length(title) between 1 and 400),
  reason text not null check (char_length(reason) <= 2000),
  failure text not null check (char_length(failure) <= 2000),
  suggestion text check (char_length(suggestion) <= 4000),
  status text not null default 'open' check (status in ('open', 'solved', 'closed')),
  status_at timestamptz not null default now(),
  written text check (written in ('line', 'file', 'summary')),
  comment_id bigint check (comment_id >= 1),
  solved_sha text check (solved_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  solved_shown boolean not null default false,
  closed_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((side is null) = (line is null)),
  check (start_line is null or line is not null),
  check ((status = 'solved') = (solved_sha is not null)),
  check (closed_by is null or status = 'closed'),
  unique (org_id, id),
  foreign key (org_id, review_id) references pull_request_reviews (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index pull_request_review_findings_pr_idx on pull_request_review_findings (org_id, repository_id, pr_number, created_at);
create index pull_request_review_findings_review_idx on pull_request_review_findings (org_id, review_id);
create index pull_request_review_findings_comment_idx on pull_request_review_findings (org_id, repository_id, comment_id) where comment_id is not null;
create index pull_request_review_findings_person_idx on pull_request_review_findings (closed_by) where closed_by is not null;
alter table pull_request_review_findings enable row level security;
alter table pull_request_review_findings force row level security;
create policy org_isolation on pull_request_review_findings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on pull_request_review_findings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on pull_request_review_findings as permissive for select to nexgile_backup using (true);
create policy guest_limit on pull_request_review_findings as restrictive for select to nexgile_app using ((select public.guest_open()));
