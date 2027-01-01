-- DRF-4 (#2449): the models of other programs that came into the company map as drafts (docs/cloud/company-map-models.md): dbt, Power BI, a semantic view, a metric view, an open semantic file.
--
-- company_map_models: one row for each model, by the name that people gave it, which each of its entries names as its source. So a newer file under the same name finds them again.
--   The file itself is not kept, and no formula of it stands here. came_from: files of a person's computer, or a folder of a connected repository (repository_id, branch, path, commit_id of
--   the last time). It is no reference: the page shows a repository only to somebody who may read it, and one that is gone to nobody. sources: the keys of the connected sources in which its
--   tables are; the model is shown to whoever may ask all of them. numbers_taken, numbers_left: what the last file had. choices: what somebody said about a number that the map had already, by
--   its place in the model: {"digest", "choice": "ours" or "both", "entry"}. It counts as long as the model says the same there.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: a new table that the release before this one does not know.
create table company_map_models (
  org_id uuid not null references organizations (id) on delete cascade,
  name text collate "C" not null check (char_length(name) between 1 and 120),
  format text not null check (format ~ '^[a-z_]{1,20}$'),
  came_from text not null check (came_from in ('files', 'repository')),
  repository_id uuid,
  branch text check (char_length(branch) between 1 and 300),
  path text check (char_length(path) <= 1000),
  commit_id text check (commit_id ~ '^[0-9a-f]{40,64}$'),
  sources text[] not null default '{}' check (cardinality(sources) <= 1000),
  numbers_taken integer not null check (numbers_taken >= 0),
  numbers_left integer not null check (numbers_left >= 0),
  choices jsonb not null default '{}' check (jsonb_typeof(choices) = 'object'),
  taken_by uuid references users (id) on delete set null,
  taken_at timestamptz not null,
  primary key (org_id, name),
  check ((came_from = 'repository') = (repository_id is not null and branch is not null and path is not null and commit_id is not null))
);
create index company_map_models_taken_by_idx on company_map_models (taken_by) where taken_by is not null;

alter table company_map_models enable row level security;
alter table company_map_models force row level security;
create policy org_isolation on company_map_models using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_models as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_models as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_models as restrictive for select to nexgile_app using ((select public.guest_open()));
