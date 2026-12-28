-- RVW-5 (#1903): the open findings of a document, gone through one question at a time
-- (apps/platform-api/src/specs/review-walk, docs/specs/comments.md#go-through-them-one-question-at-a-time).
--
-- spec_review_questions: the question that an agent wrote for a finding, with its answers. answers: `[{title, pro, con, side, change,
-- text, settles}]`, where settles names other findings that need no answer any more with this one. recommended: the answer that the agent
-- would take, by its place. after_ids: the findings that come before this one. anchor and other_anchor: the passage, and that of the
-- other place, as they stood when the answers were written: an answer goes in only where these words still stand. One for each
-- finding, written anew when the words changed. job_id: the agent job, without a foreign key: jobs are deleted after 90 days.
-- spec_review_walks: one time that the findings of a document are gone through, by everybody together. thread_ids: its findings in their
-- order. tried_ids: those that an agent was asked for a question about. refusal: why no agent job could be started (`{code, reason}`).
-- spec_review_passes: a finding that a person skipped (for that person alone), that they asked somebody about (asked_user_id), or that
-- they answered with a comment, because it has no passage.
-- What became of a finding is not kept here: it is what the comment and its suggestion say.
-- spec_suggestions.settles_thread_ids: the other findings that an answer settles: resolved when it is accepted, open again when it is
-- taken back. No foreign key: a finding that is gone needs nothing.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies.
-- area_limit (SGN-7) and private_area (KNW-3) as the comments of the document have them. Expand only: new tables, one nullable column.
create table spec_review_questions (
  org_id uuid not null,
  thread_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  job_id uuid,
  model text check (char_length(model) <= 200),
  question text not null check (char_length(question) between 1 and 200),
  why text not null check (char_length(why) <= 300),
  answers jsonb not null check (jsonb_typeof(answers) = 'array'),
  recommended smallint,
  after_ids uuid[] not null default '{}',
  anchor jsonb,
  other_anchor jsonb,
  made_at timestamptz not null,
  primary key (org_id, thread_id),
  foreign key (org_id, thread_id) references spec_comment_threads (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_review_questions_document_idx on spec_review_questions (org_id, document_id);
create index spec_review_questions_project_idx on spec_review_questions (org_id, project_id);

create table spec_review_walks (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  thread_ids uuid[] not null,
  tried_ids uuid[] not null default '{}',
  started_by uuid references users (id) on delete set null,
  started_at timestamptz not null,
  job_id uuid,
  refusal jsonb,
  unique (org_id, id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_review_walks_document_idx on spec_review_walks (org_id, document_id, started_at desc);
create index spec_review_walks_project_idx on spec_review_walks (org_id, project_id);
create index spec_review_walks_started_by_idx on spec_review_walks (started_by) where started_by is not null;

create table spec_review_passes (
  org_id uuid not null,
  walk_id uuid not null,
  thread_id uuid not null,
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid not null,
  document_id uuid not null,
  kind text not null check (kind in ('skipped', 'asked', 'answered')),
  asked_user_id uuid references users (id) on delete set null,
  created_at timestamptz not null,
  primary key (org_id, walk_id, thread_id, user_id, kind),
  foreign key (org_id, walk_id) references spec_review_walks (org_id, id) on delete cascade,
  foreign key (org_id, thread_id) references spec_comment_threads (org_id, id) on delete cascade
);
create index spec_review_passes_thread_idx on spec_review_passes (org_id, thread_id);
create index spec_review_passes_user_idx on spec_review_passes (user_id);
create index spec_review_passes_asked_idx on spec_review_passes (asked_user_id) where asked_user_id is not null;

do $$
declare t text;
begin
  foreach t in array array['spec_review_questions', 'spec_review_walks', 'spec_review_passes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or document_id in (select public.area_documents()))', t);
    execute format('create policy private_area on %I as restrictive for select to nexgile_app using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()))', t);
  end loop;
end $$;

alter table spec_suggestions add column settles_thread_ids uuid[];
