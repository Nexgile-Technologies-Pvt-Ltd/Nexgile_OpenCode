-- DFT-1: a difference between code and documents, or between two documents, as a thing with a state, a person and its
-- places (apps/platform-api/src/drift/differences, docs/specs/drift-checks.md, "Differences").
--
-- drift_differences: one row for each difference, <number> in its project, however many checks found it. question: what a
-- person has to settle, in words. state: open; code_wrong and text_wrong (a person said which side is wrong, and the work is
-- on its way); asked (somebody else has to say: asked_*); not_a_difference (a person said so, with a reason); gone (the sides
-- agree again: ended_*). ended_why: agree; not_merged (its pull request was closed without a merge); same (once merged it turned
-- out to be same_as, which has its findings now). before_merge: found in a pull request that is not merged yet, so nobody waits
-- for it. sides: the kind of each of its places, also for a reader who may not see one of them. pr_*: the pull request it came with;
-- since: when that was merged, or when it was found. opinion_*: what the agent thinks, never a decision. responsible_*: who looks after it, and
-- how that was found. work_item_id, suggestion_ids: what came of the decision. told_at: when its person was told.
--
-- drift_difference_places: its one to five places. A passage of a document by its anchor, which follows the text as the
-- anchors of requirement_sources do; or lines of code by repository, commit and path, with the names and the shapes they are
-- known by (never their numbers), so that they are found again on other lines. says: what stands there, with its secrets
-- hidden, null when the document says nothing about it; value: the few words it comes to. since: when it got these words, and
-- by whom; changed_at: when the platform last read other words there; gone_at: when the passage or the code was no longer there.
--
-- drift_difference_findings: which checks and people found it, one row for each (source_key).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies (somebody with a role on parts of a project sees a difference that has a passage in one of them, and only
-- its places there), indexes starting with org_id. People become null when they are deleted. Rows go with their project.
-- Expand only.
create table drift_differences (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  number integer not null check (number >= 1),
  question text not null check (char_length(question) between 1 and 300),
  state text not null default 'open' check (state in ('open', 'code_wrong', 'text_wrong', 'asked', 'not_a_difference', 'gone')),
  before_merge boolean not null default false,
  sides text[] not null check (cardinality(sides) between 1 and 5 and sides <@ array['requirement', 'design', 'code']),
  since timestamptz not null,
  pr_repository_id uuid,
  pr_number integer check (pr_number >= 1),
  pr_title text check (char_length(pr_title) between 1 and 300),
  pr_author text check (char_length(pr_author) between 1 and 200),
  pr_merged_at timestamptz,
  responsible_user_id uuid references users(id) on delete set null,
  responsible_why text check (responsible_why ~ '^[a-z_]{1,40}$'),
  opinion_side text check (opinion_side in ('code', 'text', 'unsure')),
  opinion_reason text check (char_length(opinion_reason) between 1 and 500),
  asked_user_id uuid references users(id) on delete set null,
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz,
  asked_words text check (char_length(asked_words) between 1 and 1000),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  decide_reason text check (char_length(decide_reason) between 1 and 1000),
  work_item_id uuid,
  suggestion_ids uuid[] not null default '{}' check (cardinality(suggestion_ids) <= 20),
  ended_at timestamptz,
  ended_why text check (ended_why in ('agree', 'not_merged', 'same')),
  same_as uuid,
  ended_repository_id uuid,
  ended_commit text check (ended_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  ended_document_id uuid,
  ended_revision bigint check (ended_revision >= 0),
  told_at timestamptz,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, project_id, number),
  check ((state = 'gone') = (ended_at is not null)),
  check ((ended_at is null) = (ended_why is null)),
  check (same_as is null or ended_why = 'same'),
  check (state <> 'asked' or asked_at is not null),
  check (state not in ('code_wrong', 'text_wrong', 'not_a_difference') or decided_at is not null),
  check (state <> 'open' or decided_at is null),
  check (state <> 'not_a_difference' or decide_reason is not null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, pr_repository_id) references repositories (org_id, id) on delete set null (pr_repository_id),
  foreign key (org_id, ended_repository_id) references repositories (org_id, id) on delete set null (ended_repository_id),
  foreign key (org_id, ended_document_id) references spec_documents (org_id, id) on delete set null (ended_document_id),
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete set null (work_item_id),
  foreign key (org_id, same_as) references drift_differences (org_id, id) on delete set null (same_as)
);
-- The project's list, by state, the newest first.
create index drift_differences_state_idx on drift_differences (org_id, project_id, state, since desc, number desc);
create index drift_differences_pull_request_idx on drift_differences (org_id, pr_repository_id, pr_number) where pr_number is not null;
create index drift_differences_ended_repository_idx on drift_differences (org_id, ended_repository_id) where ended_repository_id is not null;
create index drift_differences_ended_document_idx on drift_differences (org_id, ended_document_id) where ended_document_id is not null;
create index drift_differences_same_as_idx on drift_differences (org_id, same_as) where same_as is not null;
create index drift_differences_work_item_idx on drift_differences (org_id, work_item_id) where work_item_id is not null;
create index drift_differences_responsible_idx on drift_differences (responsible_user_id) where responsible_user_id is not null;
create index drift_differences_asked_user_idx on drift_differences (asked_user_id) where asked_user_id is not null;
create index drift_differences_asked_by_idx on drift_differences (asked_by) where asked_by is not null;
create index drift_differences_decided_by_idx on drift_differences (decided_by) where decided_by is not null;

create table drift_difference_places (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  difference_id uuid not null,
  position smallint not null check (position between 1 and 5),
  kind text not null check (kind in ('requirement', 'design', 'code')),
  document_id uuid,
  anchor text check (char_length(anchor) between 1 and 200),
  anchor_text text check (char_length(anchor_text) <= 1000),
  repository_id uuid,
  commit_sha text check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  path text check (char_length(path) between 1 and 1024),
  line_from integer check (line_from >= 1),
  line_to integer check (line_to >= line_from and line_to - line_from < 20),
  names text[] not null default '{}' check (cardinality(names) <= 10),
  shapes text[] not null default '{}' check (cardinality(shapes) <= 10),
  says text check (char_length(says) between 1 and case when kind = 'code' then 500 else 1000 end),
  value text check (char_length(value) between 1 and 100),
  since timestamptz,
  by_user_id uuid references users(id) on delete set null,
  by_name text check (char_length(by_name) between 1 and 200),
  changed_at timestamptz,
  gone_at timestamptz,
  primary key (org_id, difference_id, position),
  check ((kind = 'code') = (path is not null)),
  check ((kind <> 'code') = (document_id is not null)),
  check ((document_id is null) = (anchor is null)),
  check (kind <> 'code' or (commit_sha is not null and line_from is not null and line_to is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, difference_id) references drift_differences (org_id, id) on delete cascade,
  -- a document that is deleted for good takes its words with it
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id)
);
create index drift_difference_places_document_idx on drift_difference_places (org_id, document_id) where document_id is not null;
create index drift_difference_places_repository_idx on drift_difference_places (org_id, repository_id, path) where repository_id is not null;
create index drift_difference_places_project_idx on drift_difference_places (org_id, project_id);
create index drift_difference_places_by_user_idx on drift_difference_places (by_user_id) where by_user_id is not null;

create table drift_difference_findings (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  difference_id uuid not null,
  found_by text not null check (found_by in ('pull_request', 'automation', 'person')),
  source_key text not null check (char_length(source_key) between 1 and 200),
  user_id uuid references users(id) on delete set null,
  repository_id uuid,
  commit_sha text check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  pr_number integer check (pr_number >= 1),
  found_at timestamptz not null,
  unique (org_id, difference_id, source_key),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, difference_id) references drift_differences (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id)
);
create index drift_difference_findings_project_idx on drift_difference_findings (org_id, project_id);
create index drift_difference_findings_repository_idx on drift_difference_findings (org_id, repository_id) where repository_id is not null;
create index drift_difference_findings_user_idx on drift_difference_findings (user_id) where user_id is not null;

do $$
declare
  t text;
begin
  foreach t in array array['drift_differences', 'drift_difference_places', 'drift_difference_findings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or %s)', t,
      case t
        when 'drift_difference_places' then 'document_id in (select public.area_documents())'
        -- the places are read under their own policy: those in the reader's parts
        when 'drift_differences' then 'id in (select p.difference_id from public.drift_difference_places p where p.org_id = drift_differences.org_id and p.document_id in (select public.area_documents()))'
        else 'difference_id in (select p.difference_id from public.drift_difference_places p where p.org_id = drift_difference_findings.org_id and p.document_id in (select public.area_documents()))'
      end);
  end loop;
end $$;
