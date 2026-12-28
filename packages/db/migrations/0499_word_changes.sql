-- OLD-6 (#1951): one word instead of another in the rules of a product, and only what follows runs again
-- (apps/platform-api/src/specs/word-changes, docs/specs/terms.md, "Change a word everywhere").
--
-- word_changes: one change of words. way: only the word is exchanged (`exchange`), or an agent writes each rule again (`rewrite`). words: what
-- becomes what, and what it means here. writing: what a person says about how the rules are written. grammar: a quick model reads each
-- sentence. keep: the new words go on the project's list of terms. state: `trial` (ten texts), `making` (all), `ready`, `putting` (into the
-- documents; putting: which kind of text), `done`, `going_back`, `back`, `stopped`. terms: what became of the list of terms; terms_before: what
-- going back brings back there. At most one change of a project is under way.
--
-- word_change_texts: every text that uses one of the words: a rule, the name of a feature or a heading in it, a test case. before_text and
-- after_text with the keys of their words (feature_rules.text_key); of a test case both are JSON with its parts. parts: what the parts of a text
-- were that have more than one mark, for going back. same_meaning: only a word is another one, so what was said of the old words holds for the new.
--
-- word_change_jobs: the agent jobs of a change, and the texts each of them was asked about.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project; people, rules, documents and tests are set to null.
-- Expand only.
create table word_changes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  way text not null check (way in ('exchange', 'rewrite')),
  words jsonb not null check (jsonb_typeof(words) = 'array'),
  writing text not null default '' check (char_length(writing) <= 2000),
  grammar boolean not null default true,
  keep boolean not null default true,
  state text not null check (state in ('trial', 'making', 'ready', 'putting', 'done', 'going_back', 'back', 'stopped')),
  putting text check (putting in ('rule', 'name', 'test')),
  pause text check (pause in ('budget', 'daily_limit', 'failures', 'agent_unavailable')),
  error text check (char_length(error) <= 200),
  failures integer not null default 0 check (failures >= 0),
  budget_usd numeric(12, 6) check (budget_usd >= 0),
  spent_usd numeric(12, 6) not null default 0 check (spent_usd >= 0),
  terms text not null default 'waiting' check (terms in ('not_asked', 'waiting', 'kept', 'refused', 'back')),
  terms_before jsonb,
  started_by uuid references users (id) on delete set null,
  created_by uuid references users (id) on delete set null,
  put_by uuid references users (id) on delete set null,
  put_at timestamptz,
  back_by uuid references users (id) on delete set null,
  back_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((state = 'putting') = (putting is not null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index word_changes_project_idx on word_changes (org_id, project_id, created_at desc);
create unique index word_changes_under_way_idx on word_changes (org_id, project_id) where state in ('trial', 'making', 'ready', 'putting', 'going_back');
create index word_changes_started_by_idx on word_changes (started_by) where started_by is not null;
create index word_changes_created_by_idx on word_changes (created_by) where created_by is not null;
create index word_changes_put_by_idx on word_changes (put_by) where put_by is not null;
create index word_changes_back_by_idx on word_changes (back_by) where back_by is not null;
alter table word_changes enable row level security;
alter table word_changes force row level security;
create policy org_isolation on word_changes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on word_changes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on word_changes as permissive for select to nexgile_backup using (true);
create policy area_limit on word_changes as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table word_change_texts (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  change_id uuid not null,
  place integer not null check (place >= 1),
  is_trial boolean not null default false,
  kind text not null check (kind in ('rule', 'name', 'test')),
  document_id uuid,
  rule_id uuid,
  case_id uuid,
  title text not null check (char_length(title) <= 400),
  ref text check (char_length(ref) between 1 and 120),
  heading text check (char_length(heading) <= 200),
  is_confirmed boolean not null default false,
  same_meaning boolean not null,
  before_text text not null check (char_length(before_text) between 1 and 200000),
  before_key text not null check (before_key ~ '^[0-9a-f]{64}$'),
  after_text text check (char_length(after_text) between 1 and 200000),
  after_key text check (after_key ~ '^[0-9a-f]{64}$'),
  made_by text check (made_by in ('words', 'agent', 'person')),
  state text not null check (state in ('waiting', 'made', 'person', 'proposed', 'changed', 'left', 'back', 'kept')),
  step text check (step in ('read', 'write', 'check')),
  reason text check (reason in ('both_words', 'grammar', 'against_code', 'no_code', 'no_answer', 'approved', 'in_the_way', 'changed_meanwhile', 'gone', 'no_right')),
  why text check (char_length(why) <= 1300),
  tries integer not null default 0 check (tries >= 0),
  parts jsonb,
  suggestion_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((state = 'waiting') = (step is not null)),
  check ((after_text is null) = (after_key is null)),
  check (state not in ('made', 'proposed', 'changed') or after_text is not null),
  unique (org_id, id),
  unique (org_id, change_id, place),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, change_id) references word_changes (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete set null (rule_id),
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete set null (case_id),
  foreign key (org_id, suggestion_id) references spec_suggestions (org_id, id) on delete set null (suggestion_id)
);
create index word_change_texts_project_idx on word_change_texts (org_id, project_id);
create index word_change_texts_state_idx on word_change_texts (org_id, change_id, kind, state, place);
create index word_change_texts_document_idx on word_change_texts (org_id, document_id) where document_id is not null;
create index word_change_texts_rule_idx on word_change_texts (org_id, rule_id) where rule_id is not null;
create index word_change_texts_case_idx on word_change_texts (org_id, case_id) where case_id is not null;
create index word_change_texts_suggestion_idx on word_change_texts (org_id, suggestion_id) where suggestion_id is not null;
alter table word_change_texts enable row level security;
alter table word_change_texts force row level security;
create policy org_isolation on word_change_texts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on word_change_texts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on word_change_texts as permissive for select to nexgile_backup using (true);
create policy area_limit on word_change_texts as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table word_change_jobs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  change_id uuid not null,
  agent_job_id uuid references agent_jobs (id) on delete set null,
  step text not null check (step in ('read', 'write', 'check')),
  text_ids uuid[] not null check (cardinality(text_ids) between 1 and 200),
  tokens integer not null check (tokens >= 0),
  max_cost_usd numeric(12, 6) not null check (max_cost_usd >= 0),
  cost_usd numeric(12, 6) check (cost_usd >= 0),
  answered integer not null default 0 check (answered >= 0),
  error text check (char_length(error) <= 200),
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, change_id) references word_changes (org_id, id) on delete cascade
);
create index word_change_jobs_project_idx on word_change_jobs (org_id, project_id);
create unique index word_change_jobs_agent_job_idx on word_change_jobs (agent_job_id) where agent_job_id is not null;
create index word_change_jobs_change_idx on word_change_jobs (org_id, change_id, created_at);
alter table word_change_jobs enable row level security;
alter table word_change_jobs force row level security;
create policy org_isolation on word_change_jobs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on word_change_jobs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on word_change_jobs as permissive for select to nexgile_backup using (true);
create policy area_limit on word_change_jobs as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
