-- PRQ-9 (#2323): approving small pull requests by a rule (apps/platform-api/src/review/approvals, docs/cloud/approval-rules.md).
--
-- org_git_settings.approvals_open: the lock "Agents never approve" of the organisation. False, also without a row: it is locked, and nothing is approved. Only an owner
-- opens it. approvals_open_by, approvals_open_at: who changed it last, and when.
--
-- review_approval_rules: what a pull request of the repository has to be like: every changed file is one of `paths`, at most `max_lines` lines came or went, one of
-- `authors` opened it (empty: any person), `checks` are green (empty: all that there are), and at most `max_per_day` in a UTC day. state: `watch` writes down what the
-- rule would do, `approve` does it. watch_since: since when it watches with these conditions; whoever changes one begins again. A rule approves after 14 days of
-- watching at the earliest, which the table itself holds.
--
-- review_approvals: what a rule made of a pull request at a commit. rule: the conditions as they were then. state: `waits` (for the review, a check, the next day), `no`,
-- `would` (it only watches), `approving` (the code host is being asked), `approved`, `refused` (the code host does not take it), `taking` (it is being taken back),
-- `withdrawn`. why, about: the reason as a code, and the file, check or account that it is about. findings, checks: what the decision stood on. host_ref: the approval as
-- the host names it, or the account that gave it. host_says: its words when it refused. decided: whether people decided the same afterwards. superseded_at: a newer commit came before anybody decided.
-- The title and the text of a pull request are not kept, and not who wrote it, unless that is the reason.
--
-- At most one approval stands for a pull request and commit, and a rule has one judgement of it. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles, backup_read and guest_limit policies, indexes starting with org_id. Everything goes with its repository. Expand only.
alter table org_git_settings
  add column approvals_open boolean not null default false,
  add column approvals_open_by uuid references users (id) on delete set null,
  add column approvals_open_at timestamptz;

create table review_approval_rules (
  id uuid primary key,
  org_id uuid not null,
  repository_id uuid not null,
  paths text[] not null check (cardinality(paths) between 1 and 50 and octet_length(array_to_string(paths, ' ')) <= 20000),
  max_lines integer not null check (max_lines between 1 and 500),
  authors text[] not null default '{}' check (cardinality(authors) <= 100 and octet_length(array_to_string(authors, ' ')) <= 40000),
  checks text[] not null default '{}' check (cardinality(checks) <= 50 and octet_length(array_to_string(checks, ' ')) <= 40000),
  max_per_day smallint not null check (max_per_day between 1 and 100),
  state text not null check (state in ('watch', 'approve', 'off')),
  watch_since timestamptz not null,
  approve_since timestamptz,
  version integer not null default 1 check (version >= 1),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  constraint review_approval_rules_approves check ((state = 'approve') = (approve_since is not null)),
  constraint review_approval_rules_watched check (approve_since >= watch_since + interval '336 hours')
);
create index review_approval_rules_repository_idx on review_approval_rules (org_id, repository_id);
create index review_approval_rules_created_by_idx on review_approval_rules (created_by) where created_by is not null;
create index review_approval_rules_changed_by_idx on review_approval_rules (changed_by) where changed_by is not null;

create table review_approvals (
  id uuid primary key,
  org_id uuid not null,
  repository_id uuid not null,
  rule_id uuid,
  rule jsonb not null check (jsonb_typeof(rule) = 'object' and octet_length(rule::text) <= 262144),
  pr_number integer not null check (pr_number >= 1),
  head_sha text not null check (head_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  review_id uuid references pull_request_reviews (id) on delete set null,
  state text not null check (state in ('waits', 'no', 'would', 'approving', 'approved', 'refused', 'taking', 'withdrawn')),
  why text check (why ~ '^[a-z][a-z_]{0,59}$'),
  about text check (char_length(about) between 1 and 300),
  files integer check (files >= 0),
  lines integer check (lines >= 0),
  findings jsonb check (jsonb_typeof(findings) = 'object' and octet_length(findings::text) <= 2048),
  checks jsonb check (jsonb_typeof(checks) = 'array' and octet_length(checks::text) <= 262144),
  host_ref text check (char_length(host_ref) between 1 and 200),
  host_says text check (char_length(host_says) between 1 and 500),
  given_at timestamptz,
  taken_by uuid references users (id) on delete set null,
  taken_at timestamptz,
  decided text check (decided in ('agreed', 'differed')),
  decided_how text check (decided_how in ('merged', 'closed', 'changes_requested', 'taken_back')),
  decided_at timestamptz,
  superseded_at timestamptz,
  looked_at timestamptz not null,
  created_at timestamptz not null,
  changed_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references review_approval_rules (org_id, id) on delete set null (rule_id),
  check ((decided is null) = (decided_how is null) and (decided is null) = (decided_at is null)),
  check (state not in ('no', 'waits', 'refused', 'taking', 'withdrawn') or why is not null)
);
create unique index review_approvals_standing_idx on review_approvals (org_id, repository_id, pr_number) where state in ('approving', 'approved', 'taking');
create unique index review_approvals_judged_idx on review_approvals (org_id, rule_id, pr_number, head_sha) where state in ('waits', 'no', 'would');
create index review_approvals_pr_idx on review_approvals (org_id, repository_id, pr_number, created_at desc);
create index review_approvals_newest_idx on review_approvals (org_id, created_at desc, id desc);
create index review_approvals_rule_idx on review_approvals (org_id, rule_id, created_at desc);
create index review_approvals_review_idx on review_approvals (review_id) where review_id is not null;
create index review_approvals_taken_by_idx on review_approvals (taken_by) where taken_by is not null;
create index review_approvals_open_idx on review_approvals (looked_at) where decided is null and superseded_at is null;
create index review_approvals_head_idx on review_approvals (org_id, repository_id, head_sha) where decided is null and superseded_at is null;

do $$
declare t text;
begin
  foreach t in array array['review_approval_rules', 'review_approvals'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
