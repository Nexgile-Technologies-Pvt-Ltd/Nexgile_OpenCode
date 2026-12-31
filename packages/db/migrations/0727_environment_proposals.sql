-- MCH-4 (#2329): "Write it for me" (apps/platform-api/src/environments/propose, docs/cloud/environments.md, "Write it for me").
--
-- environment_proposals: an agent describes what a repository needs, for a person who asked for it. `writing`: a model reads the repository and writes the text,
-- `building`: the text is tried in a build, `opening`: a pull request is opened; then its end. tries: each text with what became of its build. text,
-- reasons: the newest text and why it says what it says. usd, tokens_in, tokens_out, questions, model: what the model cost. hosts: addresses that have to be
-- allowed first. pr_*: the pull request; a person merges it. look_at, claim, claimed_until: when it is looked at again, and which worker does it now; also after its
-- end while the pull request is open. added_id: the environment that came of it once the pull request was merged. environment_id: the hidden environment
-- whose builds are its tries.
-- environments.is_trial, environment_builds.is_trial: those hidden ones. No list shows them, nothing starts from them, and their disks are never copied, so a good
-- one has no copy.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and
-- indexes starting with org_id. Expand only: a new table, columns that are false in every row of before, and a check that allows more.
alter table environments add column is_trial boolean not null default false;
alter table environment_builds add column is_trial boolean not null default false;
alter table environment_builds drop constraint environment_builds_check2;
alter table environment_builds add constraint environment_builds_good_copy_check check (state <> 'good' or is_trial or copy_state in ('kept', 'going', 'gone')) not valid;
alter table environment_builds validate constraint environment_builds_good_copy_check;

create table environment_proposals (
  org_id uuid not null,
  id uuid not null,
  repository_id uuid not null,
  folder text not null default '' check (char_length(folder) <= 500),
  resource_class text not null check (resource_class in ('small', 'medium', 'large')),
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  state text not null check (state in ('writing', 'building', 'opening', 'proposed', 'failed', 'stopped')),
  is_active boolean not null generated always as (state in ('writing', 'building', 'opening')) stored,
  environment_id uuid,
  commit_sha text check (commit_sha ~ '^[0-9a-f]{7,64}$'),
  tries jsonb not null default '[]' check (jsonb_typeof(tries) = 'array' and octet_length(tries::text) <= 1000000),
  text text check (octet_length(text) between 1 and 65536),
  reasons jsonb not null default '[]' check (jsonb_typeof(reasons) = 'array' and octet_length(reasons::text) <= 20000),
  model text check (char_length(model) between 1 and 200),
  questions smallint not null default 0 check (questions between 0 and 100),
  usd numeric(12, 6) not null default 0 check (usd >= 0),
  tokens_in integer not null default 0 check (tokens_in >= 0),
  tokens_out integer not null default 0 check (tokens_out >= 0),
  waits smallint not null default 0 check (waits between 0 and 100),
  error_code text check (error_code ~ '^[a-z][a-z_]{0,39}$'),
  error_message text check (char_length(error_message) between 1 and 2000),
  hosts jsonb not null default '[]' check (jsonb_typeof(hosts) = 'array' and octet_length(hosts::text) <= 8000),
  pr_number integer check (pr_number >= 1),
  pr_url text check (char_length(pr_url) between 1 and 2000),
  pr_branch text check (char_length(pr_branch) between 1 and 250),
  pr_state text check (pr_state in ('open', 'merged', 'closed')),
  added_id uuid,
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  ended_at timestamptz,
  look_at timestamptz,
  claim uuid,
  claimed_until timestamptz,
  stop_asked_at timestamptz,
  primary key (org_id, id),
  check ((state in ('proposed', 'failed', 'stopped')) = (ended_at is not null)),
  check ((state = 'failed') = (error_code is not null)),
  check (state <> 'proposed' or (pr_number is not null and pr_url is not null and pr_state is not null)),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  foreign key (org_id, environment_id) references environments (org_id, id) on delete set null (environment_id),
  foreign key (org_id, added_id) references environments (org_id, id) on delete set null (added_id)
);
-- One at a time for a folder of a repository, whoever asks.
create unique index environment_proposals_one_active on environment_proposals (org_id, repository_id, folder) where is_active;
create index environment_proposals_newest on environment_proposals (org_id, asked_at desc, id);
create index environment_proposals_look on environment_proposals (look_at) where look_at is not null;
create index environment_proposals_repository on environment_proposals (org_id, repository_id);
create index environment_proposals_environment on environment_proposals (org_id, environment_id) where environment_id is not null;
create index environment_proposals_added on environment_proposals (org_id, added_id) where added_id is not null;
create index environment_proposals_asked_by on environment_proposals (asked_by) where asked_by is not null;
alter table environment_proposals enable row level security;
alter table environment_proposals force row level security;
create policy org_isolation on environment_proposals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on environment_proposals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on environment_proposals as permissive for select to nexgile_backup using (true);
create policy guest_limit on environment_proposals as restrictive for select to nexgile_app using ((select public.guest_open()));
