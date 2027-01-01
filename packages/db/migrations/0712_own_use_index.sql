-- migrate: no-transaction
-- CTL-12 (#2392): the rows of one chat, for whose use the next turn there is (the migration own_use). Built concurrently so that writes go on, and dropped
-- concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists spend_entries_chat_idx;
create index concurrently spend_entries_chat_idx on spend_entries (org_id, workspace_id, session_id, at desc) where session_id is not null;
