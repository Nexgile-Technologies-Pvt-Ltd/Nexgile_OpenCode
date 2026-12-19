-- DOC-3: the component registry, design categories, and the decision and category scopes of system design documents
-- (apps/platform-api/src/specs/design-docs/registry.ts and categories.ts).
--
-- spec_design_categories: a project's own design categories, beside the built-in scopes (Overview, Service, Module,
-- Decision): a name (unique in the project whatever its case) and the Markdown a new document of the category starts
-- with. A project's admins manage them; at most 50 a project (the route counts under the project's row lock).
create table spec_design_categories (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (length(name) between 1 and 60),
  starting_text text not null default '' check (length(starting_text) <= 20000),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index spec_design_categories_name_idx on spec_design_categories (org_id, project_id, lower(name));
alter table spec_design_categories enable row level security;
alter table spec_design_categories force row level security;
create policy org_isolation on spec_design_categories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_design_categories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_design_categories as permissive for select to nexgile_backup using (true);

-- spec_documents: a system design document may also be a decision (the project's decision log) or of one of the
-- project's categories (`design_category_id`; set to null when the category is deleted, and the document stays).
alter table spec_documents drop constraint spec_documents_design_scope_check;
alter table spec_documents add constraint spec_documents_design_scope_check check (design_scope in ('overview', 'service', 'module', 'decision', 'category'));
alter table spec_documents add column design_category_id uuid;
alter table spec_documents add constraint spec_documents_design_category_fkey
  foreign key (org_id, design_category_id) references spec_design_categories (org_id, id) on delete set null (design_category_id);
alter table spec_documents add constraint spec_documents_design_category_check check (design_category_id is null or design_scope = 'category');
-- (0103 indexes the column, for the foreign key and the categories' document counts)

-- spec_design_components: the ```component and ```model blocks of the project's live documents that read
-- (@nexgile/spec-model/design-blocks), rebuilt with the document's links after each new revision. `name_key` is the
-- name in lower case: two blocks with the same key are both kept and both marked as defined twice (a warning, never
-- a refusal). `details` is what the block says (responsibility, interfaces, depends on and owner; or the fields),
-- customer content like the text it comes from. Rows go with their document.
create table spec_design_components (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  kind text not null check (kind in ('component', 'model')),
  name text not null check (length(name) between 1 and 64),
  name_key text not null check (length(name_key) between 1 and 64),
  -- its place among the document's design blocks, and the line of its opening fence
  position integer not null check (position between 0 and 199),
  line integer not null check (line >= 1),
  details jsonb not null check (pg_column_size(details) <= 262144),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, document_id, position),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index spec_design_components_name_idx on spec_design_components (org_id, project_id, name_key);
alter table spec_design_components enable row level security;
alter table spec_design_components force row level security;
create policy org_isolation on spec_design_components
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_design_components as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_design_components as permissive for select to nexgile_backup using (true);

-- spec_document_mentions (DOC-4): `#Name` mentions a component or model of the registry; `target_ref` is its name's
-- key (lower case), as `name_key` above.
alter table spec_document_mentions drop constraint spec_document_mentions_target_kind_check;
alter table spec_document_mentions add constraint spec_document_mentions_target_kind_check check (target_kind in ('work_item', 'knowledge', 'feedback', 'theme', 'component'));
