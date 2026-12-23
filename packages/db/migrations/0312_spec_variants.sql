-- SCP-10: one text with differences for each variant of a product, such as country, customer or edition
-- (apps/platform-api/src/specs/variants/, docs/specs/variants.md).
--
-- spec_project_variants: one row per project that has variants. dimensions holds one or two ways in which the product differs,
-- each with its variants: [{"name": "Country", "variants": [{"code": "DE", "name": "Germany"}]}], at most 50 variants,
-- checked by the API. What holds for which variant is not here: it is in the documents, in lines such as
-- `_Variants: DE, AT_` that an export keeps. An empty list: the project had variants once. version counts the changes, so that two people who edit the list at once do
-- not overwrite each other.
--
-- test_cases.variant_mark: for which variants a test case is, as such a line says it: {"kind": "only", "codes": ["DE"]} or
-- {"kind": "not", …}; null: for all. test_runs.variant: the variant a run was made for (one code of each dimension at most),
-- so that a case has a result for each; null: for none.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, area_limit for people with a part of the project only. Rows go with their project. Expand only.

create table spec_project_variants (
  org_id uuid not null,
  project_id uuid not null,
  dimensions jsonb not null check (jsonb_typeof(dimensions) = 'array' and jsonb_array_length(dimensions) <= 2 and octet_length(dimensions::text) <= 65536),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table spec_project_variants enable row level security;
alter table spec_project_variants force row level security;
create policy org_isolation on spec_project_variants
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_project_variants as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_project_variants as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_project_variants as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

alter table test_cases add column if not exists variant_mark jsonb;
alter table test_cases
  add constraint test_cases_variant_mark_check check (jsonb_typeof(variant_mark) = 'object' and variant_mark ->> 'kind' in ('only', 'not') and jsonb_array_length(variant_mark -> 'codes') between 1 and 50) not valid;
alter table test_cases validate constraint test_cases_variant_mark_check;

alter table test_runs add column if not exists variant text[];
alter table test_runs add constraint test_runs_variant_check check (cardinality(variant) between 1 and 2) not valid;
alter table test_runs validate constraint test_runs_variant_check;
