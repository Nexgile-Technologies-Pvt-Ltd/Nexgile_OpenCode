-- RPL-8: bringing two or three products together (apps/platform-api/src/specs/product-merges, docs/specs/merge-products.md).
--
-- product_merges: one in the project of the product that stays or is built new. product_merge_sides: its old products, each
-- with a parity plan of its own against that project (RPL-1), so that the list of a side is an ordinary parity list.
--
-- product_merge_rows: one thing that the products do, with the features of each side that do it (product_merge_features: a
-- feature of a side is an item of its plan, and is in one row). choice: from which side it is taken, or that it is built new
-- or dropped, with a reason and who looks after it. name: how the feature is called in the target when it is not called as
-- before. difference: in at most three sentences, with the rules it was read from (`difference_rules`: `{ id, digest }`).
-- proposal: what the agent says of the row until a person answers: `{ difference, rules, same, at }`. feature_id: its feature in the target;
-- made_at: when the choice was carried out there, and in the lists of the sides.
--
-- product_merge_features.customers, since, risk, cost: typed by people, to choose by. Nothing is added up to points.
--
-- Expand only.
create table product_merges (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index product_merges_project_idx on product_merges (org_id, project_id, created_at, id);
create index product_merges_created_by_idx on product_merges (created_by) where created_by is not null;
alter table product_merges enable row level security;
alter table product_merges force row level security;
create policy org_isolation on product_merges
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on product_merges as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on product_merges as permissive for select to nexgile_backup using (true);

create table product_merge_sides (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  merge_id uuid not null,
  side text not null check (side in ('a', 'b', 'c')),
  plan_id uuid not null,
  unique (org_id, id),
  unique (org_id, merge_id, side),
  unique (org_id, plan_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, merge_id) references product_merges (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade
);
create index product_merge_sides_project_idx on product_merge_sides (org_id, project_id);
alter table product_merge_sides enable row level security;
alter table product_merge_sides force row level security;
create policy org_isolation on product_merge_sides
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on product_merge_sides as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on product_merge_sides as permissive for select to nexgile_backup using (true);

create table product_merge_rows (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  merge_id uuid not null,
  version integer not null default 1 check (version >= 1),
  name text check (char_length(name) between 1 and 200),
  choice text check (choice in ('side', 'new', 'drop')),
  side text check (side in ('a', 'b', 'c')),
  reason text check (char_length(reason) between 1 and 1000),
  owner_id uuid references users(id) on delete set null,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  difference text check (char_length(difference) between 1 and 1000),
  difference_rules jsonb not null default '[]' check (jsonb_typeof(difference_rules) = 'array'),
  difference_from text check (difference_from in ('agent', 'person')),
  difference_by uuid references users(id) on delete set null,
  difference_at timestamptz,
  proposal jsonb check (jsonb_typeof(proposal) = 'object'),
  feature_id uuid,
  made_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check ((choice is null) = (reason is null) and (choice is null) = (decided_at is null)),
  check (coalesce(choice = 'side', false) = (side is not null)),
  check ((difference is null) = (difference_at is null) and (difference is null) = (difference_from is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, merge_id) references product_merges (org_id, id) on delete cascade,
  foreign key (org_id, feature_id) references spec_documents (org_id, id) on delete set null (feature_id)
);
create index product_merge_rows_merge_idx on product_merge_rows (org_id, merge_id);
create index product_merge_rows_project_idx on product_merge_rows (org_id, project_id);
create index product_merge_rows_feature_idx on product_merge_rows (org_id, feature_id) where feature_id is not null;
create index product_merge_rows_owner_idx on product_merge_rows (owner_id) where owner_id is not null;
create index product_merge_rows_decided_by_idx on product_merge_rows (decided_by) where decided_by is not null;
create index product_merge_rows_difference_by_idx on product_merge_rows (difference_by) where difference_by is not null;
alter table product_merge_rows enable row level security;
alter table product_merge_rows force row level security;
create policy org_isolation on product_merge_rows
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on product_merge_rows as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on product_merge_rows as permissive for select to nexgile_backup using (true);

create table product_merge_features (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  merge_id uuid not null,
  row_id uuid not null,
  side text not null check (side in ('a', 'b', 'c')),
  item_id uuid not null,
  customers integer check (customers >= 0),
  since smallint check (since between 1950 and 2200),
  risk text check (risk in ('low', 'medium', 'high')),
  cost text check (char_length(cost) between 1 and 100),
  unique (org_id, id),
  unique (org_id, item_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, merge_id) references product_merges (org_id, id) on delete cascade,
  foreign key (org_id, row_id) references product_merge_rows (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references parity_items (org_id, id) on delete cascade
);
create index product_merge_features_merge_idx on product_merge_features (org_id, merge_id);
create index product_merge_features_row_idx on product_merge_features (org_id, row_id);
create index product_merge_features_project_idx on product_merge_features (org_id, project_id);
alter table product_merge_features enable row level security;
alter table product_merge_features force row level security;
create policy org_isolation on product_merge_features
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on product_merge_features as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on product_merge_features as permissive for select to nexgile_backup using (true);
