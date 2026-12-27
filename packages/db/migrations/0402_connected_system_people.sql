-- Each person's own sign-in at a system that has an MCP server (apps/platform-api/src/knowledge/systems/people.ts,
-- docs/specs/other-systems.md): the agent then sees there what the person who asks it may see.
--
-- connected_system_people: who signed in at which system. tokens_encrypted: the person's tokens, encrypted with the organisation's key;
--   null when the sign-in ended there, and the person signs in again. expires_at: until when the access is good, null when the system
--   does not say. renews: it can be renewed without the person. renewing_until: one request renews it now, and another one waits for
--   it: many systems take a renewal token once only.
--
-- connected_system_sign_ins: sign-ins that a person began and that did not come back yet. Of the state in the address only the
--   SHA-256 is kept. A row goes when the person comes back, and 10 minutes after it was made the next one that begins takes it along.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- keys starting with org_id. Everything goes with the connection, and when the person leaves the organisation. Expand only: two new
-- tables.
create table connected_system_people (
  org_id uuid not null,
  id uuid not null,
  connection_id uuid not null,
  user_id uuid not null,
  tokens_encrypted bytea,
  expires_at timestamptz,
  renews boolean not null,
  renewing_until timestamptz,
  signed_in_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, connection_id, user_id),
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index connected_system_people_user_idx on connected_system_people (org_id, user_id);
alter table connected_system_people enable row level security;
alter table connected_system_people force row level security;
create policy org_isolation on connected_system_people
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on connected_system_people as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on connected_system_people as permissive for select to nexgile_backup using (true);

create table connected_system_sign_ins (
  org_id uuid not null,
  id uuid not null,
  state_hash bytea not null check (octet_length(state_hash) = 32),
  connection_id uuid not null,
  user_id uuid not null,
  verifier_encrypted bytea not null,
  expires_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, state_hash),
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index connected_system_sign_ins_connection_idx on connected_system_sign_ins (org_id, connection_id);
create index connected_system_sign_ins_user_idx on connected_system_sign_ins (org_id, user_id);
alter table connected_system_sign_ins enable row level security;
alter table connected_system_sign_ins force row level security;
create policy org_isolation on connected_system_sign_ins
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on connected_system_sign_ins as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on connected_system_sign_ins as permissive for select to nexgile_backup using (true);
