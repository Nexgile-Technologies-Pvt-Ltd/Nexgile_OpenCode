-- OLD-4 (#1949): where the code and the old handbooks differ, sorted by kind, and what a person decided about it
-- (apps/platform-api/src/specs/old-specs, docs/specs/old-specs.md).
--
-- old_spec_findings.difference: of which kind it is, where the handbook says otherwise than a document or the code: another
-- number or value, another condition or field, another date or period. silent: what the handbook says nothing about. page: the
-- page of the file that the statement is on. amount: the largest amount of money that either side names. old_keys, now_keys:
-- SHA-256 of the sentences that the two sides touch (of a rule: of its words; of code: of its lines), by which a difference is known again.
-- Rows of before get the kind that their words suggest: a day or month, else a number, else a condition.
--
-- old_spec_rules: the other direction. A rule of the code that was looked for in the old files of a plan, or is being looked
-- for: `same` (with the words of the file that say it), `differs` (then there are findings), `only_code` (no file speaks of it), `waiting`
-- after a try that failed, `failed` after the last one. text_key: SHA-256 of the words that were looked for.
--
-- old_spec_decisions: what a person said of a difference: the code is right, the handbook is right, or an expert is asked. It belongs
-- to the two sides (old_keys, now_keys) and to no finding, so it still holds after another comparison, and ends when one side
-- says something else. now_side: whether today's side is a statement, lines of code, or nothing. now_text: the words of today
-- that were read. No words of an old file: a file that is taken away leaves none here. point_id: the open point that was
-- decided with it. bug_id: what is to be changed in the code.
--
-- knowledge_chunks.page_starts: where the pages after `page` begin in the passage, counted in signs without spaces, so that the page of a
-- sentence is known and not only that of the passage. Null: not known (a file that was read before this), or a file without pages.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the plan, the rule or the project. Expand only.
alter table old_spec_findings
  add column difference text check (difference in ('value', 'condition', 'period')),
  add column silent text check (char_length(silent) between 1 and 200),
  add column page integer check (page >= 1),
  add column amount numeric(18, 2) check (amount >= 0),
  add column old_keys text[] not null default '{}'::text[] check (cardinality(old_keys) <= 200),
  add column now_keys text[] not null default '{}'::text[] check (cardinality(now_keys) <= 200);

update old_spec_findings set difference = case
    when (quote || ' ' || coalesce(document_quote, '')) ~* '\m(january|february|march|april|june|july|august|september|october|november|december|januar|februar|märz|mai|juni|juli|oktober|dezember)\M' then 'period'
    when kind = 'only_old' or document_quote is null then 'condition'
    when array(select m[1] from regexp_matches(quote, '\d+(?:[.,]\d+)*', 'g') m order by 1) is distinct from array(select m[1] from regexp_matches(document_quote, '\d+(?:[.,]\d+)*', 'g') m order by 1) then 'value'
    else 'condition' end
  where kind = 'differs' or code_state = 'otherwise';

alter table knowledge_chunks add column page_starts integer[];
alter table knowledge_chunks add constraint knowledge_chunks_page_starts_check check (cardinality(page_starts) <= 4000) not valid;
alter table knowledge_chunks validate constraint knowledge_chunks_page_starts_check;

create table old_spec_rules (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  rule_id uuid not null,
  text_key text not null check (text_key ~ '^[0-9a-f]{64}$'),
  state text not null check (state in ('waiting', 'looking', 'same', 'differs', 'only_code', 'failed')),
  amount numeric(18, 2) check (amount >= 0),
  plan_file_id uuid,
  version integer check (version >= 1),
  quote text check (char_length(quote) between 1 and 1000),
  heading_path text[] not null default '{}'::text[] check (octet_length(heading_path::text) <= 32768),
  page integer check (page >= 1),
  tries smallint not null default 0 check (tries >= 0),
  error text check (char_length(error) between 1 and 80),
  run integer check (run >= 1),
  cost_usd numeric(14, 6) not null default 0 check (cost_usd >= 0),
  looked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (state <> 'same' or (quote is not null and plan_file_id is not null and version is not null)),
  check (state not in ('same', 'differs', 'only_code') or looked_at is not null),
  unique (org_id, id),
  unique (org_id, plan_id, rule_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references old_spec_plans (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete cascade,
  foreign key (org_id, plan_file_id) references old_spec_files (org_id, id) on delete cascade
);
create index old_spec_rules_rule_idx on old_spec_rules (org_id, rule_id);
create index old_spec_rules_file_idx on old_spec_rules (org_id, plan_file_id) where plan_file_id is not null;
create index old_spec_rules_project_idx on old_spec_rules (org_id, project_id);
alter table old_spec_rules enable row level security;
alter table old_spec_rules force row level security;
create policy org_isolation on old_spec_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on old_spec_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on old_spec_rules as permissive for select to nexgile_backup using (true);
create policy area_limit on old_spec_rules as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table old_spec_decisions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  kind text not null check (kind in ('value', 'condition', 'period', 'only_code', 'only_handbook')),
  outcome text not null check (outcome in ('code', 'handbook', 'expert')),
  reason text check (char_length(reason) between 1 and 2000),
  old_keys text[] not null default '{}'::text[] check (cardinality(old_keys) <= 200),
  now_keys text[] not null default '{}'::text[] check (cardinality(now_keys) <= 200),
  now_side text not null check (now_side in ('said', 'code', 'none')),
  now_text text check (char_length(now_text) between 1 and 4000),
  rule_id uuid,
  document_id uuid,
  point_id uuid,
  bug_id uuid,
  expert_user_id uuid references users (id) on delete set null,
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz not null default now(),
  check (cardinality(old_keys) + cardinality(now_keys) > 0),
  check ((outcome = 'expert') or reason is not null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete set null (rule_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, point_id) references open_points (org_id, id) on delete set null (point_id),
  foreign key (org_id, bug_id) references test_bugs (org_id, id) on delete set null (bug_id)
);
create index old_spec_decisions_project_idx on old_spec_decisions (org_id, project_id, decided_at desc, id desc);
create index old_spec_decisions_rule_idx on old_spec_decisions (org_id, rule_id) where rule_id is not null;
create index old_spec_decisions_document_idx on old_spec_decisions (org_id, document_id) where document_id is not null;
create index old_spec_decisions_point_idx on old_spec_decisions (org_id, point_id) where point_id is not null;
create index old_spec_decisions_bug_idx on old_spec_decisions (org_id, bug_id) where bug_id is not null;
create index old_spec_decisions_expert_idx on old_spec_decisions (expert_user_id) where expert_user_id is not null;
create index old_spec_decisions_decided_by_idx on old_spec_decisions (decided_by) where decided_by is not null;
alter table old_spec_decisions enable row level security;
alter table old_spec_decisions force row level security;
create policy org_isolation on old_spec_decisions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on old_spec_decisions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on old_spec_decisions as permissive for select to nexgile_backup using (true);
create policy area_limit on old_spec_decisions as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
