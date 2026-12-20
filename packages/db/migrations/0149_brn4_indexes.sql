-- migrate: no-transaction
-- BRN-4 (#715): the two partial indexes of 0148, built concurrently on their existing tables so that writes go on
-- during the build. Each is dropped concurrently first, because a failed build leaves an invalid index and the file
-- runs again from the top.
--
-- A spec project's agent workspaces of fewer repositories, one per set a person may read (`spec_access_key`).
drop index concurrently if exists workspaces_spec_access_idx;
create index concurrently workspaces_spec_access_idx
  on workspaces (org_id, spec_project_id, spec_access_key) where spec_access_key is not null;
-- The answers that ran on a workspace, for the foreign key's `set null (workspace_id)` when a workspace is deleted.
drop index concurrently if exists spec_agent_chat_messages_workspace;
create index concurrently spec_agent_chat_messages_workspace
  on spec_agent_chat_messages (workspace_id) where workspace_id is not null;
