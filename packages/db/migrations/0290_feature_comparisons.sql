-- RPO-16 (#990): features of several projects that are the same capability, and how they differ
-- (apps/platform-api/src/specs/comparisons, docs/specs/compare-systems.md). A system is a project.
--
-- feature_vectors: what the language model of the search by meaning (LNG-1) makes of a feature document: text_key is the
-- SHA-256 of the text it read, so a changed document is read again. embedding is null for a text it gives no vector for.
-- Plain real[], since one look compares a few hundred of them and needs no index.
--
-- feature_looks: the newest look for features that may be the same in two or three projects, one row for each such set of
-- projects (project_a < project_b < project_c). features_read counts those with a vector while the worker reads them;
-- by_meaning: whether the model took part, else only words and names count. error: why it failed, a code.
-- feature_look_pairs: what it found. why: what speaks for a pair; shared: names of tables and routes in the code of both.
--
-- feature_pair_refusals: two features of which somebody said that they are not the same. No look offers them again.
--
-- feature_comparisons: features of which somebody said that they are the same, with feature_comparison_features. job_id is
-- the agent job that compares them. A feature with compared_at null came after the last comparison.
-- feature_comparison_rows: what the agent said: what a row is about, whether the systems say the same (null: one system
-- alone says something, or a feature was taken out since), and in what they differ. feature_comparison_cells: the rules of
-- a row; text_key is the words' key when they were compared. The words themselves stay in feature_rules alone.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. People become null when they are deleted; everything goes with its project, its
-- document or its rule. Expand only.
create table feature_vectors (
  org_id uuid not null,
  document_id uuid not null,
  project_id uuid not null,
  model text not null check (char_length(model) between 1 and 200),
  text_key text not null check (text_key ~ '^[0-9a-f]{64}$'),
  embedding real[] check (cardinality(embedding) between 1 and 4096),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, document_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index feature_vectors_project_idx on feature_vectors (org_id, project_id);
alter table feature_vectors enable row level security;
alter table feature_vectors force row level security;
create policy org_isolation on feature_vectors
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_vectors as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_vectors as permissive for select to nexgile_backup using (true);

create table feature_looks (
  id uuid primary key,
  org_id uuid not null,
  project_a uuid not null,
  project_b uuid not null,
  project_c uuid,
  state text not null default 'looking' check (state in ('looking', 'done', 'failed')),
  error text check (char_length(error) between 1 and 80),
  features integer not null default 0 check (features >= 0),
  features_read integer not null default 0 check (features_read >= 0),
  by_meaning boolean not null default false,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz,
  check (project_a < project_b and (project_c is null or project_b < project_c)),
  check ((ended_at is not null) = (state in ('done', 'failed'))),
  check ((error is not null) = (state = 'failed')),
  unique (org_id, id),
  unique nulls not distinct (org_id, project_a, project_b, project_c),
  foreign key (org_id, project_a) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, project_b) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, project_c) references spec_projects (org_id, id) on delete cascade
);
create index feature_looks_project_b_idx on feature_looks (org_id, project_b);
create index feature_looks_project_c_idx on feature_looks (org_id, project_c) where project_c is not null;
create index feature_looks_created_by_idx on feature_looks (created_by) where created_by is not null;
alter table feature_looks enable row level security;
alter table feature_looks force row level security;
create policy org_isolation on feature_looks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_looks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_looks as permissive for select to nexgile_backup using (true);

create table feature_look_pairs (
  org_id uuid not null,
  look_id uuid not null,
  feature_a uuid not null,
  feature_b uuid not null,
  score real not null check (score >= 0 and score <= 1),
  why text[] not null check (why <@ array['name', 'meaning', 'code', 'words']),
  shared text[] not null default '{}' check (cardinality(shared) <= 10),
  primary key (org_id, look_id, feature_a, feature_b),
  check (feature_a < feature_b),
  foreign key (org_id, look_id) references feature_looks (org_id, id) on delete cascade,
  foreign key (org_id, feature_a) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, feature_b) references spec_documents (org_id, id) on delete cascade
);
create index feature_look_pairs_a_idx on feature_look_pairs (org_id, feature_a);
create index feature_look_pairs_b_idx on feature_look_pairs (org_id, feature_b);
alter table feature_look_pairs enable row level security;
alter table feature_look_pairs force row level security;
create policy org_isolation on feature_look_pairs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_look_pairs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_look_pairs as permissive for select to nexgile_backup using (true);

create table feature_pair_refusals (
  org_id uuid not null,
  feature_a uuid not null,
  feature_b uuid not null,
  refused_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, feature_a, feature_b),
  check (feature_a < feature_b),
  foreign key (org_id, feature_a) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, feature_b) references spec_documents (org_id, id) on delete cascade
);
create index feature_pair_refusals_b_idx on feature_pair_refusals (org_id, feature_b);
create index feature_pair_refusals_refused_by_idx on feature_pair_refusals (refused_by) where refused_by is not null;
alter table feature_pair_refusals enable row level security;
alter table feature_pair_refusals force row level security;
create policy org_isolation on feature_pair_refusals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_pair_refusals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_pair_refusals as permissive for select to nexgile_backup using (true);

create table feature_comparisons (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  job_id uuid references agent_jobs (id) on delete set null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  compared_at timestamptz,
  compared_by uuid references users (id) on delete set null,
  check (compared_by is null or compared_at is not null),
  unique (org_id, id)
);
create index feature_comparisons_org_idx on feature_comparisons (org_id, created_at desc, id desc);
create index feature_comparisons_job_idx on feature_comparisons (job_id) where job_id is not null;
create index feature_comparisons_created_by_idx on feature_comparisons (created_by) where created_by is not null;
create index feature_comparisons_compared_by_idx on feature_comparisons (compared_by) where compared_by is not null;
alter table feature_comparisons enable row level security;
alter table feature_comparisons force row level security;
create policy org_isolation on feature_comparisons
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_comparisons as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_comparisons as permissive for select to nexgile_backup using (true);

create table feature_comparison_features (
  org_id uuid not null,
  comparison_id uuid not null,
  document_id uuid not null,
  added_by uuid references users (id) on delete set null,
  added_at timestamptz not null default now(),
  compared_at timestamptz,
  primary key (org_id, comparison_id, document_id),
  foreign key (org_id, comparison_id) references feature_comparisons (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index feature_comparison_features_document_idx on feature_comparison_features (org_id, document_id);
create index feature_comparison_features_added_by_idx on feature_comparison_features (added_by) where added_by is not null;
alter table feature_comparison_features enable row level security;
alter table feature_comparison_features force row level security;
create policy org_isolation on feature_comparison_features
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_comparison_features as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_comparison_features as permissive for select to nexgile_backup using (true);

create table feature_comparison_rows (
  id uuid primary key,
  org_id uuid not null,
  comparison_id uuid not null,
  position integer not null check (position >= 1),
  about text not null check (char_length(about) between 1 and 200),
  result text check (result in ('same', 'different')),
  note text check (char_length(note) between 1 and 500),
  created_at timestamptz not null default now(),
  check (note is null or result = 'different'),
  unique (org_id, id),
  unique (org_id, comparison_id, position),
  foreign key (org_id, comparison_id) references feature_comparisons (org_id, id) on delete cascade
);
alter table feature_comparison_rows enable row level security;
alter table feature_comparison_rows force row level security;
create policy org_isolation on feature_comparison_rows
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_comparison_rows as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_comparison_rows as permissive for select to nexgile_backup using (true);

create table feature_comparison_cells (
  org_id uuid not null,
  comparison_id uuid not null,
  row_id uuid not null,
  rule_id uuid not null,
  text_key text not null check (text_key ~ '^[0-9a-f]{64}$'),
  primary key (org_id, comparison_id, rule_id),
  foreign key (org_id, comparison_id) references feature_comparisons (org_id, id) on delete cascade,
  foreign key (org_id, row_id) references feature_comparison_rows (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete cascade
);
create index feature_comparison_cells_row_idx on feature_comparison_cells (org_id, row_id);
create index feature_comparison_cells_rule_idx on feature_comparison_cells (org_id, rule_id);
alter table feature_comparison_cells enable row level security;
alter table feature_comparison_cells force row level security;
create policy org_isolation on feature_comparison_cells
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_comparison_cells as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_comparison_cells as permissive for select to nexgile_backup using (true);
