-- HND-01: the item history and comments name the MCP client a change came through ("via Claude Code").
--
-- work_item_events.source_ref (SPC-12's column) already holds what made a change of source `github`; for source `mcp`
-- it now holds the client's registered name (HND-06's oauth_clients.client_name for an OAuth grant, the token's name
-- for a personal API token, PLT-14). work_item_comments gets the same column, for comments of source `mcp`. Null when
-- the client has no name: the web app then shows "MCP" as before.
alter table work_item_comments
  add column source_ref text check (length(source_ref) between 1 and 300);
