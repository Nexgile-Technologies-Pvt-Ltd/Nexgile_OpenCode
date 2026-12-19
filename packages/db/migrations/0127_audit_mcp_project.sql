-- migrate: no-transaction
-- ACC-4: whether a coding agent worked on a project (the project home's getting-started checklist,
-- apps/platform-api/src/specs/project-home.ts): one successful `mcp.tool_called` audit event whose `details.projectId`
-- is the project. Without this index the test walks every MCP call of the organisation (0008's index by action, up to
-- PLT-10's 1,000,000 rows) when the project has none. Partial: only successful MCP calls, keyed by organisation and
-- project. Built concurrently on the existing table; dropped first, because a failed build leaves an invalid index and
-- the file runs again from the top.
drop index concurrently if exists audit_events_mcp_project_idx;
create index concurrently audit_events_mcp_project_idx on audit_events (org_id, (details ->> 'projectId')) where action = 'mcp.tool_called' and outcome = 'success';
