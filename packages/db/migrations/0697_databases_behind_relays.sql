-- WIS-4 (#2366): a database that a chat can ask may stand in the company's own network, where their relay calls it (docs/cloud/data-connections.md,
-- docs/cloud/inner-systems.md). Then the program's end of the connection is not in a workspace: it is this service, which asks for the chats.
--
-- relay_tunnels.data_connection_id: for which database this service opened it; then there is no workspace and no runner.
-- relay_system_uses.data_connection_id: the same in the record, where workspace_name is the name of the connection of the database. Who asked what
-- stands in data_questions.
--
-- 0698 builds the indexes.
--
-- Expand only: the release before this one reads and writes the rows of workspaces as before, and makes none of the others.
alter table relay_tunnels
  alter column workspace_id drop not null,
  alter column runner_instance_id drop not null,
  add column data_connection_id uuid,
  add constraint relay_tunnels_data_connection_fkey foreign key (org_id, data_connection_id) references data_connections (org_id, id) on delete cascade,
  add constraint relay_tunnels_program_check check (num_nonnulls(workspace_id, data_connection_id) = 1 and (workspace_id is null) = (runner_instance_id is null));

alter table relay_system_uses
  alter column workspace_id drop not null,
  add column data_connection_id uuid,
  add constraint relay_system_uses_program_check check (num_nonnulls(workspace_id, data_connection_id) = 1) not valid;
alter table relay_system_uses validate constraint relay_system_uses_program_check;
