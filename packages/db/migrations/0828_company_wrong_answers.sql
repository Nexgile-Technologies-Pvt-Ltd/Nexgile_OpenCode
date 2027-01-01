-- DRF-5 (#2450): "This is wrong" becomes a better company map (apps/platform-api/src/company-map/wrong, docs/cloud/company-map-wrong-answers.md).
--
-- company_wrong_answers: an answer about data that somebody called wrong, and what became of it. question, question_key: as it was asked, and the same words however they were typed. connection_id,
--   plan: how it was counted, as in company_map_asked; connection_id null: through the map. needs: the sources that it was counted from, by their keys: whoever may not ask all of them does not see
--   it. state: looking (the agent looks why), found (it proposes a change), in_map (the change is a proposal at its entry), better (that one was approved), right (the answer was right), unsure (nobody
--   knows yet), refused. cause, reason: what was wrong, or why it was right. sentence: what the agent says to whoever wrote it, without a number of the answer. entry: kind and id of what it is about.
--   change: which fields of which entries get another value, and the ids of the questions with known answers that come out better or worse with it. change_key: the same change found from another
--   question has the same one, and then both are one row. looker_id: whose rights and whose money the agent uses. held_by, held_until, tries, next_try_at: which worker has it.
--
-- company_wrong_said: what one person said of it: what is wrong, and the right number when they know it, which is a value of a source that they wrote down. about_kind, about_id: of which answer. One
--   for each person, so that whoever says it thirty times is one. told_state: what the person has heard of already. In no audit row, no log and no mail.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: two new tables that the release before this one does not know.
create table company_wrong_answers (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  question text not null check (char_length(question) between 1 and 1000),
  question_key text not null check (char_length(question_key) = 64),
  connection_id uuid,
  plan jsonb not null check (jsonb_typeof(plan) = 'object'),
  needs text[] not null default '{}',
  state text not null check (state in ('looking', 'found', 'in_map', 'better', 'right', 'unsure', 'refused')),
  cause text check (cause in ('meaning', 'link', 'rule', 'sources')),
  reason text check (char_length(reason) between 1 and 40),
  sentence text check (char_length(sentence) between 1 and 1000),
  entry jsonb check (jsonb_typeof(entry) = 'object'),
  change jsonb check (jsonb_typeof(change) = 'object'),
  change_key text check (char_length(change_key) = 64),
  time_zone text not null check (char_length(time_zone) between 1 and 100),
  looker_id uuid references users (id) on delete set null,
  model text check (char_length(model) between 1 and 300),
  usd numeric(14, 6) default 0 check (usd >= 0),
  rounds integer not null default 0 check (rounds >= 0),
  tries integer not null default 0 check (tries >= 0),
  held_by text check (char_length(held_by) between 1 and 100),
  held_until timestamptz,
  next_try_at timestamptz,
  created_at timestamptz not null,
  looked_at timestamptz,
  proposed_at timestamptz,
  ended_at timestamptz,
  ended_by uuid references users (id) on delete set null,
  primary key (org_id, id),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade,
  check ((state = 'looking') = (next_try_at is not null)),
  check ((state in ('better', 'right', 'refused')) = (ended_at is not null)),
  check (state not in ('found', 'in_map') or change is not null),
  check ((change is null) = (change_key is null))
);
-- the same question is looked at once at a time, and the same change stands there once
create unique index company_wrong_answers_question_idx on company_wrong_answers (org_id, question_key, needs) where state in ('looking', 'found', 'in_map', 'unsure');
create unique index company_wrong_answers_change_idx on company_wrong_answers (org_id, change_key) where state in ('found', 'in_map');
create index company_wrong_answers_order_idx on company_wrong_answers (org_id, created_at desc, id desc);
create index company_wrong_answers_due_idx on company_wrong_answers (next_try_at) where state = 'looking';
create index company_wrong_answers_in_map_idx on company_wrong_answers (org_id) where state in ('found', 'in_map');
create index company_wrong_answers_ended_idx on company_wrong_answers (ended_at) where ended_at is not null;
create index company_wrong_answers_connection_idx on company_wrong_answers (org_id, connection_id) where connection_id is not null;
create index company_wrong_answers_looker_idx on company_wrong_answers (looker_id) where looker_id is not null;
create index company_wrong_answers_ended_by_idx on company_wrong_answers (ended_by) where ended_by is not null;

create table company_wrong_said (
  org_id uuid not null,
  id uuid not null,
  wrong_id uuid not null,
  person_id uuid not null references users (id) on delete cascade,
  about_kind text not null check (about_kind in ('asked', 'page', 'across', 'question')),
  about_id uuid not null,
  question text not null check (char_length(question) between 1 and 1000),
  said text check (char_length(said) between 1 and 600),
  right_is text check (char_length(right_is) between 1 and 60),
  right_row text check (char_length(right_row) between 1 and 200),
  at timestamptz not null,
  told_state text check (char_length(told_state) between 1 and 40),
  primary key (org_id, id),
  foreign key (org_id, wrong_id) references company_wrong_answers (org_id, id) on delete cascade,
  check (said is not null or right_is is not null),
  check (right_row is null or right_is is not null)
);
create unique index company_wrong_said_once_idx on company_wrong_said (org_id, wrong_id, person_id);
create index company_wrong_said_person_idx on company_wrong_said (person_id, org_id, at desc);

do $$
declare
  name text;
begin
  foreach name in array array['company_wrong_answers', 'company_wrong_said'] loop
    execute format('alter table %I enable row level security', name);
    execute format('alter table %I force row level security', name);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', name);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', name);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', name);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
  end loop;
end $$;
