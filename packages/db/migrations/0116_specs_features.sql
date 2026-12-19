-- DOC-1.1 (#694): living feature documents. A feature document is a project document of kind `feature` (no spec, a
-- name and a title, like SPC-08's product documents): what one feature of the product does today. Specs are changes;
-- a spec names the features it changes (`spec_feature_links`), and when it is finished the feature is brought up to
-- date (DOC-1.2). apps/platform-api/src/specs/features.ts.
--
-- The kind check of 0105 (KB-3's `knowledge`) gets `feature`. The new check allows every row the old one did, so it is
-- added `not valid` (no scan under the table's lock) and validated afterwards (a scan that lets reads and writes go
-- on). The release before this one never writes a feature, so it works with either check.
--
-- A feature's name is its file in a repository (`.nexgile/features/<name>.md`, DOC-1.3), not a file of the steering
-- folder, so it is unique among the project's features only: 0012's `spec_documents_project_kind_name_key` (project,
-- kind, name) already holds that rule, deleted features included, so a name stays taken until `specs.purge` removes
-- the deleted feature (30 days). 0045's index (one name across product and steering documents) stays as it is.
alter table spec_documents drop constraint if exists spec_documents_kind_check;
alter table spec_documents
  add constraint spec_documents_kind_check
  check (kind in ('requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design', 'skill', 'knowledge', 'feature')) not valid;
alter table spec_documents validate constraint spec_documents_kind_check;

-- spec_feature_links: the features a spec changes (at most 20 a spec; the route counts under the spec's row lock and
-- checks that both are of the same project). A link goes with its spec and with its feature document (purged 30 days
-- after a delete); while either is deleted it is not shown. `created_by` is set to null when the person is deleted.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: a new table nothing before this release reads.
create table spec_feature_links (
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  document_id uuid not null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, spec_id, document_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
-- A feature's Changes: the specs linked to it, newest first (and the purge of a document's links).
create index spec_feature_links_document_idx on spec_feature_links (org_id, document_id, created_at);
alter table spec_feature_links enable row level security;
alter table spec_feature_links force row level security;
create policy org_isolation on spec_feature_links
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_feature_links as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_feature_links as permissive for select to nexgile_backup using (true);
