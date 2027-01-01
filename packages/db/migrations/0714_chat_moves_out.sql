-- CLI-6 (#2375): a chat of a workspace that a person brings to their computer (apps/platform-api/src/modules/chat-moves/out.ts,
-- docs/cloud/move-a-chat.md). It is a row of chat_moves with way 'to_computer', which 0685 made room for.
--
-- from_chat_id: the number of the chat in the workspace; chat_id is the one that it has on the computer, once it is there. state 'packing': the
-- workspace makes the file; 'ready': the computer can read it. size_bytes is null until the file is made. failure: 'too_large' (it weighs more
-- than a move may), 'folder' (Git is in the middle of something there), 'no_chat' (the chat is gone).
--
-- Expand only: a column, more words in two lists, and a value that may be missing. The code of before reads rows with way 'to_cloud' only.
alter table chat_moves add column from_chat_id text;
alter table chat_moves alter column size_bytes drop not null;
alter table chat_moves drop constraint chat_moves_state_check;
alter table chat_moves add constraint chat_moves_state_check
  check (state in ('uploading', 'taking', 'taken', 'failed', 'dropped', 'expired', 'packing', 'ready')) not valid;
alter table chat_moves validate constraint chat_moves_state_check;
alter table chat_moves drop constraint chat_moves_failure_check;
alter table chat_moves add constraint chat_moves_failure_check
  check (failure in ('no_room', 'outdated', 'damaged', 'workspace', 'failed', 'too_large', 'folder', 'no_chat')) not valid;
alter table chat_moves validate constraint chat_moves_failure_check;
alter table chat_moves add constraint chat_moves_way_out
  check ((way = 'to_computer') = (from_chat_id is not null) and (way = 'to_computer' or size_bytes is not null) and length(from_chat_id) between 1 and 200) not valid;
alter table chat_moves validate constraint chat_moves_way_out;
