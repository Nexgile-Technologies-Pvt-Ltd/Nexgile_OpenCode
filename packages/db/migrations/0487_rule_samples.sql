-- OLD-5 (#1950): how sure a team can be that the rules read in the code of an old system are right: experts grade a sample that is
-- drawn by chance (apps/platform-api/src/specs/rule-samples, docs/specs/rule-checks.md, "How sure can we be").
--
-- rule_samples: one draw. repository_ids: the repositories of the old system whose rules it is of. seed: what the draw follows from; the same
-- seed and rules give the same sample. goal_share, goal_within: the share of right rules that is wanted, and how narrow its range has to
-- be. population: all business rules of that moment. first_size: the rules to grade that the goal asks for before anything is known;
-- size: how many of those drawn are to be graded, by what is known now. ended_because: the range is narrow enough (`enough`), every rule is
-- graded (`all`), or a person ended it (`person`); null: it is graded.
--
-- rule_sample_layers: the parts of the rules that each have their share of the sample: a feature, apart where money moves; without a
-- title: small features together. size: all rules of the layer.
--
-- rule_sample_rules: the drawn rules in the order of the draw, with the words they had then; they are never changed. is_double: two
-- experts grade it, and neither is told.
--
-- rule_sample_people: who grades, and the rule that the person has before them until held_until, so that nobody else gets it meanwhile.
--
-- rule_sample_grades: every answer. nth: the first person who graded the rule, or the second; the first one's answer counts for the
-- figure. replaced_at: the person said something else since. check_id: the check of the rule (rule_checks) that the answer became.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project; people, rules and features are set to null.
-- Expand only.
create table rule_samples (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  number integer not null check (number >= 1),
  repository_ids uuid[] not null check (cardinality(repository_ids) between 1 and 200),
  seed text not null check (seed ~ '^[0-9a-f]{32}$'),
  goal_share numeric(4, 3) not null check (goal_share > 0 and goal_share < 1),
  goal_within numeric(4, 3) not null check (goal_within > 0 and goal_within < 1),
  population integer not null check (population >= 1),
  drawn integer not null check (drawn >= 1 and drawn <= population),
  first_size integer not null check (first_size >= 1 and first_size <= drawn),
  size integer not null check (size >= first_size and size <= drawn),
  ended_because text check (ended_because in ('enough', 'all', 'person')),
  ended_at timestamptz,
  ended_by uuid references users (id) on delete set null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((ended_at is null) = (ended_because is null)),
  unique (org_id, id),
  unique (org_id, project_id, number),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index rule_samples_created_by_idx on rule_samples (created_by) where created_by is not null;
create index rule_samples_ended_by_idx on rule_samples (ended_by) where ended_by is not null;
alter table rule_samples enable row level security;
alter table rule_samples force row level security;
create policy org_isolation on rule_samples
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_samples as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_samples as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_samples as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table rule_sample_layers (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  sample_id uuid not null,
  nth integer not null check (nth >= 1),
  document_id uuid,
  title text check (char_length(title) between 1 and 400),
  money boolean not null,
  size integer not null check (size >= 1),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, sample_id, nth),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, sample_id) references rule_samples (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create index rule_sample_layers_project_idx on rule_sample_layers (org_id, project_id);
create index rule_sample_layers_document_idx on rule_sample_layers (org_id, document_id) where document_id is not null;
alter table rule_sample_layers enable row level security;
alter table rule_sample_layers force row level security;
create policy org_isolation on rule_sample_layers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_sample_layers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_sample_layers as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_sample_layers as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table rule_sample_rules (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  sample_id uuid not null,
  place integer not null check (place >= 1),
  layer_id uuid not null,
  is_double boolean not null default false,
  rule_id uuid,
  document_id uuid,
  title text not null check (char_length(title) <= 400),
  ref text check (char_length(ref) between 1 and 120),
  heading text check (char_length(heading) <= 200),
  rule_text text not null check (char_length(rule_text) between 1 and 4000),
  text_key text not null check (text_key ~ '^[0-9a-f]{64}$'),
  code_key text not null check (code_key ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, sample_id, place),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, sample_id) references rule_samples (org_id, id) on delete cascade,
  foreign key (org_id, layer_id) references rule_sample_layers (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete set null (rule_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create index rule_sample_rules_project_idx on rule_sample_rules (org_id, project_id);
create index rule_sample_rules_layer_idx on rule_sample_rules (org_id, layer_id);
create index rule_sample_rules_rule_idx on rule_sample_rules (org_id, rule_id) where rule_id is not null;
create index rule_sample_rules_document_idx on rule_sample_rules (org_id, document_id) where document_id is not null;
alter table rule_sample_rules enable row level security;
alter table rule_sample_rules force row level security;
create policy org_isolation on rule_sample_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_sample_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_sample_rules as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_sample_rules as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table rule_sample_people (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  sample_id uuid not null,
  user_id uuid not null references users (id) on delete cascade,
  sample_rule_id uuid,
  held_until timestamptz,
  added_by uuid references users (id) on delete set null,
  added_at timestamptz not null default now(),
  removed_at timestamptz,
  unique (org_id, id),
  unique (org_id, sample_id, user_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, sample_id) references rule_samples (org_id, id) on delete cascade,
  foreign key (org_id, sample_rule_id) references rule_sample_rules (org_id, id) on delete set null (sample_rule_id)
);
create index rule_sample_people_project_idx on rule_sample_people (org_id, project_id);
create index rule_sample_people_user_idx on rule_sample_people (user_id);
create index rule_sample_people_added_by_idx on rule_sample_people (added_by) where added_by is not null;
create index rule_sample_people_held_idx on rule_sample_people (org_id, sample_rule_id) where sample_rule_id is not null;
alter table rule_sample_people enable row level security;
alter table rule_sample_people force row level security;
create policy org_isolation on rule_sample_people
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_sample_people as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_sample_people as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_sample_people as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table rule_sample_grades (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  sample_id uuid not null,
  sample_rule_id uuid not null,
  user_id uuid references users (id) on delete set null,
  nth smallint not null check (nth >= 1),
  answer text not null check (answer in ('right', 'nearly', 'wrong', 'handbook', 'unknown')),
  right_text text check (char_length(right_text) between 1 and 4000),
  check_id uuid,
  graded_at timestamptz not null default now(),
  replaced_at timestamptz,
  check ((answer in ('nearly', 'handbook')) = (right_text is not null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, sample_id) references rule_samples (org_id, id) on delete cascade,
  foreign key (org_id, sample_rule_id) references rule_sample_rules (org_id, id) on delete cascade,
  foreign key (org_id, check_id) references rule_checks (org_id, id) on delete set null (check_id)
);
create unique index rule_sample_grades_now_idx on rule_sample_grades (org_id, sample_rule_id, user_id) where replaced_at is null and user_id is not null;
create unique index rule_sample_grades_nth_idx on rule_sample_grades (org_id, sample_rule_id, nth) where replaced_at is null;
create index rule_sample_grades_sample_idx on rule_sample_grades (org_id, sample_id, graded_at);
create index rule_sample_grades_project_idx on rule_sample_grades (org_id, project_id);
create index rule_sample_grades_user_idx on rule_sample_grades (user_id) where user_id is not null;
create index rule_sample_grades_check_idx on rule_sample_grades (org_id, check_id) where check_id is not null;
alter table rule_sample_grades enable row level security;
alter table rule_sample_grades force row level security;
create policy org_isolation on rule_sample_grades
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_sample_grades as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_sample_grades as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_sample_grades as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
