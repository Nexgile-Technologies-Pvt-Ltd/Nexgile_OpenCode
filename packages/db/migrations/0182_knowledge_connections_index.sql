-- migrate: no-transaction
-- SRC-2 (#893): the sources of a connection, which its page counts and its removal finds. Built concurrently so that
-- writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid index and the
-- file runs again from the top.
drop index concurrently if exists knowledge_sources_connection;
create index concurrently knowledge_sources_connection on knowledge_sources (org_id, connection_id) where connection_id is not null;
