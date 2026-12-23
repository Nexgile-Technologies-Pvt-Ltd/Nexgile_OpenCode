-- migrate: no-transaction
-- SRC-7 (#910): the sources with something that is open without an account, which `knowledge_readable()` of the migration before
-- looks up for every reader. Built concurrently so that writes go on during the build, and dropped concurrently first, because a
-- failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_principals_everyone;
create index concurrently knowledge_principals_everyone on knowledge_principals (org_id, id) where kind = 'everyone';
