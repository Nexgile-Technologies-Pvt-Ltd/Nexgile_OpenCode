-- migrate: no-transaction
-- SSK-2: at most one live copy of each skill Nexgile ships in a project (0108's `skill_source`); a deleted copy does
-- not count. The seed (on project creation and the `specs.skills.seed_writing_rules` job) also finds the projects
-- that lack a copy through it. Built concurrently and dropped first, because a failed build leaves an invalid index
-- and the file runs again from the top.
drop index concurrently if exists spec_documents_skill_source;
create unique index concurrently spec_documents_skill_source on spec_documents (project_id, skill_source) where skill_source is not null and deleted_at is null;
