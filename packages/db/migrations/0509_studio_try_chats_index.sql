-- migrate: no-transaction
-- CHT-6 (#1988): the conversations of a project, and the messages of one of them (0508).
drop index concurrently if exists studio_tries_chat_idx;
create index concurrently studio_tries_chat_idx on studio_tries (org_id, project_id, chat_id, id) where chat_id is not null;
