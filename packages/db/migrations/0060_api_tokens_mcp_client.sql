-- HND-04: a personal API token used on the Specs MCP endpoint (`/mcp`) keeps the MCP client its last `initialize`
-- named (`{ "mcpClient": { "name", "version" } }`, each cut to 100 characters), as HND-06's `oauth_grants` does, so the
-- tool calls of a stateless server can name the client in the audit log. Nothing else is kept here.
alter table api_tokens
  add column last_client_info jsonb check (last_client_info is null or (jsonb_typeof(last_client_info) = 'object' and octet_length(last_client_info::text) <= 2048));
