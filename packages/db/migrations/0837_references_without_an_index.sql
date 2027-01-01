-- migrate: no-transaction
-- Two references of the newest migrations had no index that PostgreSQL could use when what they name goes (apps/platform-api/test/privacy-schema.integration.ts):
--   pull_requests.agent_workspace_id (PRQ-5, 0833): each workspace that is deleted read the pull requests of every organisation.
--   company_map_number_hears.watch_id (USE-6, 0836): its two indexes hold a part of the rows each, and a part is not taken for the whole.
-- Built concurrently so that writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top. Expand only.
drop index concurrently if exists pull_requests_agent_workspace_ref_idx;
create index concurrently pull_requests_agent_workspace_ref_idx on pull_requests (agent_workspace_id) where agent_workspace_id is not null;
drop index concurrently if exists company_map_number_hears_watch_ref_idx;
create index concurrently company_map_number_hears_watch_ref_idx on company_map_number_hears (org_id, watch_id);
