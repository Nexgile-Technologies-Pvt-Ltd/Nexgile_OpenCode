-- migrate: no-transaction
-- ACC-4: whether a coding agent worked on a project, without the calls of the product's own agent (its client
-- `nexgile-specs-agent`, whose calls are recorded as `mcp.tool_called` too): one question to Ask the agent ticked
-- "Connect a coding agent". 0127's index with that condition, so that the test stays one probe on a project where the
-- own agent called a tool many thousand times. Built concurrently, dropped first, because a failed build leaves an
-- invalid index and the file runs again from the top; then 0127's index, which nothing reads any more, goes.
drop index concurrently if exists audit_events_mcp_coding_agent_idx;
create index concurrently audit_events_mcp_coding_agent_idx on audit_events (org_id, (details ->> 'projectId')) where action = 'mcp.tool_called' and outcome = 'success' and (details ->> 'clientId') is distinct from 'nexgile-specs-agent';
drop index concurrently if exists audit_events_mcp_project_idx;
