-- RPL-1 (#1035): does the new system do everything the old one did? (apps/platform-api/src/specs/parity,
-- docs/specs/parity.md).
--
-- parity_plans: a plan compares two sides, each a project and a folder of its feature tree (a feature document and
-- everything below it; no title: the whole tree). It belongs to the project of the new side. The names of the old
-- project and of both folders are kept, so that the plan still says what it compared after they are purged: a title
-- without its document is a folder that is gone, never the whole tree. synced: what the feature documents of both sides
-- looked like when the items were last compared with them; the items are brought up to date when they are read.
--
-- parity_items: one row for each feature of the old side and for each rule of these features (feature_rules), and one
-- for each feature and rule of the new side that nothing old is paired with (state `added`). old_name, old_ref and
-- old_text are the last ones seen, old_digest a hash of the words (of a feature: of its rules' words). late: it came up
-- on the old side after the plan was started, at created_at. old_gone: since old_gone_at it is `deleted`, `moved` out of
-- the folder, or its line `left` its document; the row stays, with its last name.
-- state is worked out from the decision (reconcile.ts): `open` until a person decided, while a drop waits for the second
-- person, and again when what was decided on changed (look_again holds why); decision, reason and who stay visible.
-- judged: the words and hashes the decision was made on. A dropped feature takes its undecided rules with it (state
-- `dropped` without a decision of their own). second_id: the person named to agree to a drop; agreed_by: who agreed.
-- Proof: the test case and the two executions in which it passed, one on each system.
--
-- parity_targets: the features or rules of the new side an item is paired with, any number for each item, and one new
-- one may stand for several old ones. Last names and `gone` as above.
--
-- parity_events: the history of an item: pairs, decisions, the second person's answer, `look_again`, proofs. data holds
-- the state, the reason and, for a decision, the words it was made on. Events of one action share a batch_id.
--
-- People become null when their account goes. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles and backup_read policies, indexes starting with org_id. A plan goes with its project,
-- everything else with the plan. Expand only.
create table parity_plans (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  new_feature_id uuid,
  new_feature_title text check (char_length(new_feature_title) <= 300),
  old_project_id uuid,
  old_project_name text not null check (char_length(old_project_name) <= 200),
  old_feature_id uuid,
  old_feature_title text check (char_length(old_feature_title) <= 300),
  version integer not null default 1 check (version >= 1),
  synced text check (char_length(synced) <= 200),
  synced_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check (new_feature_id is null or new_feature_title is not null),
  check (old_feature_id is null or old_feature_title is not null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, old_project_id) references spec_projects (org_id, id) on delete set null (old_project_id),
  foreign key (org_id, new_feature_id) references spec_documents (org_id, id) on delete set null (new_feature_id),
  foreign key (org_id, old_feature_id) references spec_documents (org_id, id) on delete set null (old_feature_id)
);
create index parity_plans_project_idx on parity_plans (org_id, project_id, created_at);
create index parity_plans_old_project_idx on parity_plans (org_id, old_project_id) where old_project_id is not null;
create index parity_plans_new_feature_idx on parity_plans (org_id, new_feature_id) where new_feature_id is not null;
create index parity_plans_old_feature_idx on parity_plans (org_id, old_feature_id) where old_feature_id is not null;
create index parity_plans_created_by_idx on parity_plans (created_by) where created_by is not null;
alter table parity_plans enable row level security;
alter table parity_plans force row level security;
create policy org_isolation on parity_plans
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_plans as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_plans as permissive for select to nexgile_backup using (true);

create table parity_items (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  level text not null check (level in ('feature', 'rule')),
  parent_id uuid,
  position integer not null check (position >= 0),
  depth smallint not null default 1 check (depth between 1 and 50),
  old_feature_id uuid,
  old_rule_id uuid,
  old_name text check (char_length(old_name) <= 300),
  old_ref text check (char_length(old_ref) <= 80),
  old_text text check (char_length(old_text) <= 4000),
  old_digest text check (char_length(old_digest) <= 64),
  old_gone text check (old_gone in ('deleted', 'moved', 'left')),
  old_gone_at timestamptz,
  late boolean not null default false,
  state text not null check (state in ('open', 'kept', 'changed', 'dropped', 'added')),
  decision text check (decision in ('kept', 'changed', 'dropped')),
  reason text check (char_length(reason) between 1 and 2000),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  second_id uuid references users(id) on delete set null,
  agreed_by uuid references users(id) on delete set null,
  agreed_at timestamptz,
  judged jsonb check (jsonb_typeof(judged) = 'object' and octet_length(judged::text) <= 1048576),
  look_again text[] not null default '{}' check (look_again <@ array['old_wording', 'new_wording', 'old_gone', 'new_gone', 'pairs', 'rules']),
  look_again_at timestamptz,
  test_case_id uuid,
  old_execution_id uuid,
  new_execution_id uuid,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check ((level = 'rule') = (parent_id is not null)),
  check (level = 'rule' or (old_rule_id is null and old_ref is null and old_text is null)),
  check ((old_gone is null) = (old_gone_at is null)),
  check ((decision is null) = (decided_at is null)),
  check ((decision is null) = (judged is null)),
  check (agreed_at is null or decision = 'dropped'),
  check (state <> 'added' or decision is null),
  check (state in ('open', 'added') or state = decision or (level = 'rule' and state = 'dropped' and decision is null)),
  check (state <> 'dropped' or decision is null or agreed_at is not null),
  check ((look_again = '{}') = (look_again_at is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade,
  foreign key (org_id, parent_id) references parity_items (org_id, id) on delete cascade,
  foreign key (org_id, old_feature_id) references spec_documents (org_id, id) on delete set null (old_feature_id),
  foreign key (org_id, old_rule_id) references feature_rules (org_id, id) on delete set null (old_rule_id),
  foreign key (org_id, test_case_id) references test_cases (org_id, id) on delete set null (test_case_id),
  foreign key (org_id, old_execution_id) references test_executions (org_id, id) on delete set null (old_execution_id),
  foreign key (org_id, new_execution_id) references test_executions (org_id, id) on delete set null (new_execution_id)
);
-- The page: the features of a plan in the order of their trees, and the rules of one of them.
create index parity_items_features_idx on parity_items (org_id, plan_id, position, id) where level = 'feature';
create index parity_items_parent_idx on parity_items (org_id, parent_id, position, id) where parent_id is not null;
-- One row for each old feature and rule of a plan.
create unique index parity_items_old_feature_key on parity_items (org_id, plan_id, old_feature_id) where level = 'feature' and old_feature_id is not null;
create unique index parity_items_old_rule_key on parity_items (org_id, plan_id, old_rule_id) where old_rule_id is not null;
-- What goes, or becomes null, with the rows these name.
create index parity_items_project_idx on parity_items (org_id, project_id);
create index parity_items_old_feature_idx on parity_items (org_id, old_feature_id) where old_feature_id is not null;
create index parity_items_old_rule_idx on parity_items (org_id, old_rule_id) where old_rule_id is not null;
create index parity_items_test_case_idx on parity_items (org_id, test_case_id) where test_case_id is not null;
create index parity_items_old_execution_idx on parity_items (org_id, old_execution_id) where old_execution_id is not null;
create index parity_items_new_execution_idx on parity_items (org_id, new_execution_id) where new_execution_id is not null;
create index parity_items_decided_by_idx on parity_items (decided_by) where decided_by is not null;
create index parity_items_second_idx on parity_items (second_id) where second_id is not null;
create index parity_items_agreed_by_idx on parity_items (agreed_by) where agreed_by is not null;
alter table parity_items enable row level security;
alter table parity_items force row level security;
create policy org_isolation on parity_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_items as permissive for select to nexgile_backup using (true);

create table parity_targets (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  item_id uuid not null,
  feature_id uuid,
  rule_id uuid,
  name text not null check (char_length(name) <= 300),
  ref text check (char_length(ref) <= 80),
  text text check (char_length(text) <= 4000),
  digest text check (char_length(digest) <= 64),
  gone text check (gone in ('deleted', 'moved', 'left')),
  gone_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((gone is null) = (gone_at is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references parity_items (org_id, id) on delete cascade,
  foreign key (org_id, feature_id) references spec_documents (org_id, id) on delete set null (feature_id),
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete set null (rule_id)
);
create index parity_targets_item_idx on parity_targets (org_id, item_id, created_at, id);
create index parity_targets_plan_idx on parity_targets (org_id, plan_id);
create unique index parity_targets_rule_key on parity_targets (org_id, item_id, rule_id) where rule_id is not null;
create index parity_targets_project_idx on parity_targets (org_id, project_id);
create index parity_targets_feature_idx on parity_targets (org_id, feature_id) where feature_id is not null;
create index parity_targets_rule_idx on parity_targets (org_id, rule_id) where rule_id is not null;
create index parity_targets_created_by_idx on parity_targets (created_by) where created_by is not null;
alter table parity_targets enable row level security;
alter table parity_targets force row level security;
create policy org_isolation on parity_targets
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_targets as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_targets as permissive for select to nexgile_backup using (true);

create table parity_events (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  item_id uuid not null,
  batch_id uuid not null,
  kind text not null check (kind in ('paired', 'decided', 'drop_asked', 'drop_agreed', 'drop_refused', 'reopened', 'look_again', 'holds_again', 'proof')),
  actor_user_id uuid references users(id) on delete set null,
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 1048576),
  at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references parity_items (org_id, id) on delete cascade
);
create index parity_events_item_idx on parity_events (org_id, item_id, at desc, id desc);
create index parity_events_batch_idx on parity_events (org_id, plan_id, batch_id);
create index parity_events_project_idx on parity_events (org_id, project_id);
create index parity_events_actor_idx on parity_events (actor_user_id) where actor_user_id is not null;
alter table parity_events enable row level security;
alter table parity_events force row level security;
create policy org_isolation on parity_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_events as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_events as permissive for select to nexgile_backup using (true);
