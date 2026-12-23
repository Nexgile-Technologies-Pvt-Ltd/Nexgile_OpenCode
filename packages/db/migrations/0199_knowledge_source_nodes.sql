-- SRC-4.1 (#901): what a connected source chose, and the tree it was listed from
-- (apps/platform-api/src/knowledge/connectors/source-nodes.ts, connectors/confluence.ts).
--
-- knowledge_sources.settings: what the source reads of its connection's document system. For Confluence:
-- `{"space": {"id", "key"}}`, and `"page": {"id"}` for one page with everything below it or `"label": "<name>"` for the
-- pages with that label. Null for a source without a connection.
--
-- knowledge_source_nodes: a document system whose lists do not say in which folder a page is, or that only answer everything
-- that is there, is read here first: each page, folder and attached file with the one it is below. Once a listing is
-- complete (`listing`, one id for each, a later one is greater), the rows of older ones go, `chosen` says which pages belong
-- to the source and `folders` the names of the folders its file is in. The rows stay between runs; the next listing writes
-- only what changed besides its id. `labelled_in` is the listing that found the chosen label on the page.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, keys starting with org_id. Everything goes with its source. Expand only: a new table, and a nullable column
-- nothing before this release reads.
create table knowledge_source_nodes (
  org_id uuid not null references organizations (id) on delete cascade,
  source_id uuid not null,
  node_id text not null check (char_length(node_id) between 1 and 200),
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- The page or folder it is in there, whether that one was listed or not; null at the top.
  parent_id text check (char_length(parent_id) between 1 and 200),
  name text not null check (char_length(name) <= 1000),
  url text check (char_length(url) <= 4000),
  version text check (char_length(version) <= 200),
  modified_at timestamptz,
  media_type text check (char_length(media_type) <= 255),
  size_bytes bigint check (size_bytes >= 0),
  listing uuid not null,
  labelled_in uuid,
  chosen boolean not null default false,
  folders jsonb not null default '[]'::jsonb check (jsonb_typeof(folders) = 'array' and octet_length(folders::text) <= 32768),
  primary key (org_id, source_id, node_id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete cascade
);
-- The files of a page.
create index knowledge_source_nodes_parent on knowledge_source_nodes (org_id, source_id, parent_id);
-- A page by its title: what a link in another page names.
create index knowledge_source_nodes_name on knowledge_source_nodes (org_id, source_id, kind, lower(left(name, 200)));
alter table knowledge_source_nodes enable row level security;
alter table knowledge_source_nodes force row level security;
create policy org_isolation on knowledge_source_nodes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_source_nodes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_source_nodes as permissive for select to nexgile_backup using (true);

alter table knowledge_sources add column settings jsonb check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 32768);
