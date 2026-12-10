-- WEB-17: the last error a workspace reported for an organisation's shared AI connection, for its admins.
--
-- A workspace's runner sends `runner.warning` `org_ai_connection_error` when a chat on a shared connection fails with
-- an error about the connection (the key, the account, the model, reaching the provider). platform-api keeps the latest
-- one per connection: its code (one of `AI_CONNECTION_ERROR_CODES`, never the provider's text), when it happened and
-- which workspace said so. `errors_from_version` is the organisation's AI settings version from which errors count:
-- creating the connection, a new key and a change of its provider, address or models set it to the new version and
-- clear the last error, so a runner still on the settings before is not shown as a problem of the new ones.
alter table org_ai_connections
  add column last_error_code text check (last_error_code ~ '^[a-z0-9_]{1,40}$'),
  add column last_error_at timestamptz,
  add column last_error_workspace_id uuid references workspaces(id) on delete set null,
  add column errors_from_version int not null default 0 check (errors_from_version >= 0),
  add constraint org_ai_connections_last_error_check check ((last_error_code is null) = (last_error_at is null));
