-- PRQ-5 (#2319): what a person writes about a pull request in Cowork: comments beside the lines, a review that is sent as one piece, questions, and what they
-- handed to an agent (docs/cloud/review-pull-requests.md, apps/platform-api/src/pull-requests/{review,ask,repair}).
--
-- pull_request_own_reviews: one row for each person and pull request. `body` is the text of the review that they are writing; `version` counts its changes, so that two
-- tabs do not overwrite each other. `state`: `writing`; `waiting` for the job that sends it; `sending` until `held_until` by one program; `sent`; `stopped` with
-- its `problem`, the `part` that the Git host refused and its `words`. `as_person`: with the person's own account there, else as our bot. `total` comments were to
-- go, and `there` of them stand at the host. `body_tried_at` and `decision_tried_at`: this was on its way when no answer came, so whoever goes on looks first
-- whether it is there. What is at the host is no longer here.
--
-- pull_request_drafts: the comments that go with it: at lines of the difference (`print` is a fingerprint of those lines, never the lines), or as an answer in a
-- conversation of the host (`reply_to`). `tried_at` as above. `words`: why the host refused this one.
--
-- pull_request_questions: what somebody asked about the change, for their own eyes, and what the model answered: `answer` holds the text, and the places in the
-- code that show it, without the lines.
--
-- pull_request_repairs: which thread repairs what: `about` names a draft, a comment of the host, or a check that failed on a commit.
--
-- org_git_settings.approve_own: whether people may approve a pull request of their own, or one that an agent opened for them.
--
-- All of it goes with its pull request (`pull_requests.sweep`), and what a person wrote with their membership.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Expand only.
create table pull_request_own_reviews (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  pull_request_id uuid not null,
  user_id uuid not null,
  body text not null default '' check (char_length(body) <= 20000),
  version integer not null default 0 check (version >= 0),
  state text not null default 'writing' check (state in ('writing', 'waiting', 'sending', 'sent', 'stopped')),
  decision text check (decision in ('comment', 'approve', 'ask_for_changes')),
  as_person boolean,
  head_sha text check (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  problem text check (char_length(problem) between 1 and 60),
  part text check (part in ('comment', 'body', 'decision')),
  words text check (char_length(words) between 1 and 1000),
  total integer not null default 0 check (total >= 0),
  there integer not null default 0 check (there >= 0),
  body_tried_at timestamptz,
  decision_tried_at timestamptz,
  tries smallint not null default 0 check (tries >= 0),
  held_until timestamptz,
  asked_at timestamptz,
  done_at timestamptz,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, pull_request_id, user_id),
  foreign key (org_id, pull_request_id) references pull_requests (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  check ((state = 'stopped') = (problem is not null)),
  check ((state = 'sending') = (held_until is not null)),
  check (state = 'writing' or (decision is not null and as_person is not null and head_sha is not null and asked_at is not null))
);
create index pull_request_own_reviews_user_idx on pull_request_own_reviews (org_id, user_id);

create table pull_request_drafts (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  pull_request_id uuid not null,
  user_id uuid not null,
  path text check (char_length(path) between 1 and 4096),
  side text check (side in ('old', 'new')),
  line_from integer check (line_from > 0),
  line_to integer check (line_to >= line_from),
  print text check (char_length(print) between 1 and 64),
  reply_to text check (char_length(reply_to) between 1 and 200),
  head_sha text not null check (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  body text not null check (char_length(body) between 1 and 20000),
  version integer not null default 1 check (version > 0),
  words text check (char_length(words) between 1 and 1000),
  tried_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  foreign key (org_id, pull_request_id) references pull_requests (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  check (num_nulls(path, side, line_from, line_to, print) in (0, 5)),
  check ((path is null) = (reply_to is not null))
);
create index pull_request_drafts_of_idx on pull_request_drafts (org_id, pull_request_id, user_id, created_at, id);
create index pull_request_drafts_user_idx on pull_request_drafts (org_id, user_id);

create table pull_request_questions (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  pull_request_id uuid not null,
  user_id uuid not null,
  head_sha text not null check (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  question text not null check (char_length(question) between 1 and 4000),
  place jsonb check (jsonb_typeof(place) = 'object'),
  state text not null check (state in ('waiting', 'writing', 'written', 'failed')),
  problem text check (char_length(problem) between 1 and 60),
  answer jsonb check (jsonb_typeof(answer) = 'object'),
  model text check (char_length(model) between 1 and 200),
  tokens_in bigint not null default 0 check (tokens_in >= 0),
  tokens_out bigint not null default 0 check (tokens_out >= 0),
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  tries smallint not null default 0 check (tries >= 0),
  held_until timestamptz,
  asked_at timestamptz not null,
  answered_at timestamptz,
  foreign key (org_id, pull_request_id) references pull_requests (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  check ((state = 'written') = (answer is not null)),
  check ((answer is null) = (answered_at is null)),
  check ((state = 'failed') = (problem is not null)),
  check ((state = 'writing') = (held_until is not null))
);
create index pull_request_questions_of_idx on pull_request_questions (org_id, pull_request_id, user_id, asked_at desc);
create index pull_request_questions_user_idx on pull_request_questions (org_id, user_id);

create table pull_request_repairs (
  org_id uuid not null references organizations (id) on delete cascade,
  pull_request_id uuid not null,
  about text not null check (char_length(about) between 1 and 300),
  thread_id uuid not null,
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  primary key (org_id, pull_request_id, about),
  foreign key (org_id, pull_request_id) references pull_requests (org_id, id) on delete cascade,
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete cascade
);
create index pull_request_repairs_thread_idx on pull_request_repairs (org_id, thread_id);
create index pull_request_repairs_asked_by_idx on pull_request_repairs (asked_by) where asked_by is not null;

alter table org_git_settings add column approve_own boolean not null default false;

do $$
declare t text;
begin
  foreach t in array array['pull_request_own_reviews', 'pull_request_drafts', 'pull_request_questions', 'pull_request_repairs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
