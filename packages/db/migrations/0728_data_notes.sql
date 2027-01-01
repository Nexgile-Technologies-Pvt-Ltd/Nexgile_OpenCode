-- WIS-5 (#2367): what people know about the databases that a chat can ask (docs/cloud/data-questions.md), so that an agent counts what they mean.
--
-- data_notes: one note about a table (schema_name, table_name) or about a word that people use (term), such as "active customer". Several people can write about the
--   same one, and may not agree: the agent asks then which one counts. state: kept, or proposed by an agent and not yet taken over by a person; only
--   kept ones are given to an agent. person_id: who wrote it, or for whom the agent worked that proposed it. kept_by: who took a proposed one over.
--   workspace_id, session_id: the chat that it was proposed in. version: goes up with each change.
--
-- A check of the connection writes data_tables anew, so a note names its table and does not point to it: it is there again when the table is.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- A note goes with its connection. Expand only: a new table that the release before this one does not know.
create table data_notes (
  org_id uuid not null,
  id uuid not null,
  connection_id uuid not null,
  schema_name text check (char_length(schema_name) between 1 and 300),
  table_name text check (char_length(table_name) between 1 and 300),
  term text check (char_length(term) between 1 and 80),
  note text not null check (char_length(note) between 1 and 600),
  state text not null check (state in ('kept', 'proposed')),
  person_id uuid references users (id) on delete set null,
  is_from_agent boolean not null default false,
  kept_by uuid references users (id) on delete set null,
  workspace_id uuid references workspaces (id) on delete set null,
  session_id text check (char_length(session_id) between 1 and 200),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade,
  check ((schema_name is null) = (table_name is null)),
  check ((table_name is null) <> (term is null)),
  check (state = 'kept' or is_from_agent)
);
create index data_notes_connection_idx on data_notes (org_id, connection_id, state, updated_at desc, id desc);
create index data_notes_table_idx on data_notes (org_id, connection_id, lower(table_name)) where table_name is not null;
create index data_notes_person_idx on data_notes (person_id) where person_id is not null;
create index data_notes_kept_by_idx on data_notes (kept_by) where kept_by is not null;
create index data_notes_workspace_idx on data_notes (workspace_id) where workspace_id is not null;

alter table data_notes enable row level security;
alter table data_notes force row level security;
create policy org_isolation on data_notes using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on data_notes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on data_notes as permissive for select to nexgile_backup using (true);
create policy guest_limit on data_notes as restrictive for select to nexgile_app using ((select public.guest_open()));
