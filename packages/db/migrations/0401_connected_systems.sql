-- Any other system that has an MCP server, as a place where a project's agent may look (apps/platform-api/src/knowledge/systems,
-- docs/specs/other-systems.md). Such a system is a row of knowledge_connections of the kind `mcp`.
--
-- knowledge_connection_tools: what the server can do, as the last check found it, in the server's order (`position`).
--   does: what the server says of the tool: it `reads`, it `writes`, or nothing (`unsaid`). is_on: the agent may use it. One that
--     writes never is. title, description, input_schema: the server's own words, which the agent reads as data.
--
-- project_connected_systems: the projects whose agent may look there. Who chose it is in the audit log.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- keys starting with org_id. Everything goes with the connection, the project or the organisation. Expand only: two new tables.
create table knowledge_connection_tools (
  org_id uuid not null,
  connection_id uuid not null,
  name text not null check (name ~ '^[A-Za-z0-9_./:-]{1,128}$'),
  position integer not null check (position >= 0),
  title text check (char_length(title) between 1 and 200),
  description text check (char_length(description) between 1 and 4000),
  input_schema jsonb not null check (jsonb_typeof(input_schema) = 'object' and octet_length(input_schema::text) <= 65536),
  does text not null check (does in ('reads', 'writes', 'unsaid')),
  is_on boolean not null default false,
  primary key (org_id, connection_id, name),
  check (not (is_on and does = 'writes')),
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete cascade
);
alter table knowledge_connection_tools enable row level security;
alter table knowledge_connection_tools force row level security;
create policy org_isolation on knowledge_connection_tools
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_connection_tools as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_connection_tools as permissive for select to nexgile_backup using (true);

create table project_connected_systems (
  org_id uuid not null,
  project_id uuid not null,
  connection_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (org_id, project_id, connection_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete cascade
);
create index project_connected_systems_connection_idx on project_connected_systems (org_id, connection_id);
alter table project_connected_systems enable row level security;
alter table project_connected_systems force row level security;
create policy org_isolation on project_connected_systems
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on project_connected_systems as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on project_connected_systems as permissive for select to nexgile_backup using (true);
