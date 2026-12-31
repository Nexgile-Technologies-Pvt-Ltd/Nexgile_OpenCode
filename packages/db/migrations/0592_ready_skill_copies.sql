-- migrate: no-transaction
-- BLD-6 (#2205): the copies of ready skills in the newest versions of projects (apps/platform-api/src/studio/skills/ready, docs/agents/skills.md). The head of such a file says which
-- ready skill and which version it is a copy of, and only these files are in the index, so an organisation with thousands of projects finds them at once. Expand only.
drop index concurrently if exists studio_files_ready_idx;
create index concurrently studio_files_ready_idx on studio_files (org_id, project_id, path)
  where to_version is null and path >= 'skills/' and path < 'skills0' and strpos(left(content, 4000), 'nexgile-skill') > 0;
