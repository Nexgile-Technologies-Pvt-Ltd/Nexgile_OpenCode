-- DPH-7 (#2242): one page made of a feature and its second page (apps/platform-api/src/specs/one-page/join.ts,
-- docs/specs/features.md#one-page-for-each-feature).
--
-- feature_joins: that a person joined a feature with the spec of the same name. spec_slug and spec_title: what the second page was called; its
-- old address leads to the feature, also after the spec was purged (spec_id is null then). state: `writing` (the text of the spec goes to the
-- page; pressing again goes on), `joined`, `taking_back` (what moved is back, the page gets its text of before), `taken_back`. ids: where each
-- requirement, criterion and heading of the spec is on the page (`{"1.2": {"id": "AC-MAT-001.2"}}`), with the words of its heading until the two
-- are joined (`text`) and the number that it had there (`was`); numbers: which numbers the platform gave for it (`{"1": "REQ-MAT-001"}`), so that a second try gives none.
-- before_version_id: the version with the text of the page of before. design_id: the design of the feature that was made from the spec's.
--
-- feature_join_rows: what the join changed: a row of another table (`place`, `row_id`), with the columns of it that were changed, before and
-- after. before null: the join made the row. Taking back puts `before` where `after` still stands. Ids, numbers and places in a text, and of a
-- link to a heading its words; no other words of a page. The rows go with the spec, 30 days later, when nothing can be taken back any more.
--
-- Tenant convention and policies as of 0498: only the platform's own work reads feature_join_rows; whoever may not see the feature does not
-- see that it was joined.
-- Expand only: new tables.
create table feature_joins (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  feature_id uuid not null,
  spec_id uuid,
  spec_slug text not null check (char_length(spec_slug) between 1 and 64),
  spec_title text not null check (char_length(spec_title) between 1 and 200),
  state text not null default 'writing' check (state in ('writing', 'joined', 'taking_back', 'taken_back')),
  ids jsonb not null default '{}'::jsonb check (jsonb_typeof(ids) = 'object'),
  numbers jsonb not null default '{}'::jsonb check (jsonb_typeof(numbers) = 'object'),
  before_version_id uuid,
  design_id uuid,
  joined_by uuid references users (id) on delete set null,
  joined_at timestamptz,
  taken_back_by uuid references users (id) on delete set null,
  taken_back_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check (state <> 'joined' or joined_at is not null),
  check ((state = 'taken_back') = (taken_back_at is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, feature_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete set null (spec_id),
  foreign key (org_id, design_id) references spec_documents (org_id, id) on delete set null (design_id)
);
-- A spec is joined once at a time, and so is a feature: two people who press at the same moment go on with the same join.
create unique index feature_joins_spec_key on feature_joins (org_id, spec_id) where spec_id is not null and state <> 'taken_back';
create unique index feature_joins_feature_key on feature_joins (org_id, feature_id) where state <> 'taken_back';
create index feature_joins_project_idx on feature_joins (org_id, project_id, spec_slug);
create index feature_joins_feature_idx on feature_joins (org_id, feature_id);
create index feature_joins_spec_idx on feature_joins (org_id, spec_id) where spec_id is not null;
create index feature_joins_design_idx on feature_joins (org_id, design_id) where design_id is not null;
create index feature_joins_joined_by_idx on feature_joins (joined_by) where joined_by is not null;
create index feature_joins_taken_back_by_idx on feature_joins (taken_back_by) where taken_back_by is not null;

create table feature_join_rows (
  org_id uuid not null,
  join_id uuid not null,
  place text not null check (place ~ '^[a-z_]{1,63}$'),
  row_id uuid not null,
  before jsonb check (jsonb_typeof(before) = 'object'),
  after jsonb not null check (jsonb_typeof(after) = 'object'),
  primary key (org_id, join_id, place, row_id),
  foreign key (org_id, join_id) references feature_joins (org_id, id) on delete cascade
);

alter table feature_joins enable row level security;
alter table feature_joins force row level security;
create policy org_isolation on feature_joins
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_joins as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_joins as permissive for select to nexgile_backup using (true);
create policy private_area on feature_joins as restrictive for select to nexgile_app using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()));
create policy area_limit on feature_joins as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or feature_id in (select public.area_documents()));

alter table feature_join_rows enable row level security;
alter table feature_join_rows force row level security;
create policy org_isolation on feature_join_rows
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_join_rows as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_join_rows as permissive for select to nexgile_backup using (true);
