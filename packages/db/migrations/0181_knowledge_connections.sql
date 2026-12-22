-- SRC-2 (#893): the organisation's connections to its document systems
-- (apps/platform-api/src/knowledge/connections/store.ts, docs/adr/0023-document-system-app-registrations.md).
--
-- knowledge_connections: one app or service account of the customer (`kind`: SharePoint Online, Confluence Cloud,
-- Confluence Data Center) with which the organisation, not a person, reads chosen places. `config` holds what is not
-- secret: the tenant or the base address, the app's id, what kind of credential it is, and the chosen sites or spaces with
-- what the last check found there. `credential_encrypted` is the secret, the certificate's key or the token, encrypted
-- with the organisation's key under a label of its own; no route answers it. `state` is `ok`, `failing` or `paused` (the
-- API checks the names it knows, and tells `expired` from `credential_expires_at`).
--
-- knowledge_sources: a source of a document system points to its connection. When the connection is removed the source
-- stays with its files (`connection_id` null, state `disconnected`), or a job removes both.
--
-- People: created_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled
-- and forced, the org_isolation, platform_roles and backup_read policies, keys starting with org_id. Everything goes with
-- the organisation. Expand only: a new table and a nullable column nothing before this release reads; the foreign key is
-- added `not valid` and validated afterwards. Its index is 0182's, built concurrently.
create table knowledge_connections (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  name text not null check (char_length(name) between 1 and 100),
  config jsonb not null check (jsonb_typeof(config) = 'object' and octet_length(config::text) <= 262144),
  credential_encrypted bytea not null check (octet_length(credential_encrypted) <= 131072),
  credential_expires_at timestamptz,
  state text not null default 'ok' check (state ~ '^[a-z][a-z0-9_]{0,39}$'),
  last_checked_at timestamptz,
  last_error_code text check (last_error_code ~ '^[a-z][a-z0-9_]{0,59}$'),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id)
);
-- One name per organisation, in any case.
create unique index knowledge_connections_name on knowledge_connections (org_id, lower(name));
alter table knowledge_connections enable row level security;
alter table knowledge_connections force row level security;
create policy org_isolation on knowledge_connections
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_connections as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_connections as permissive for select to nexgile_backup using (true);

alter table knowledge_sources add column connection_id uuid;
alter table knowledge_sources
  add constraint knowledge_sources_connection_fk foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete set null (connection_id) not valid;
alter table knowledge_sources validate constraint knowledge_sources_connection_fk;
