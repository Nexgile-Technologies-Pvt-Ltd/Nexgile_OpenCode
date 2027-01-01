-- AUT-2 (#2349): a task of a workspace can wait for a message in a channel of a chat program (apps/platform-api/src/cowork/task-triggers/chats.ts,
-- docs/cloud/start-a-task.md).
--
-- cowork_chat_accounts.sees_rooms: what the chat program said when it was asked whether this person reads a channel there: the id of a row of
--   cowork_chat_rooms, and true or false. A channel that is not in it was not asked for. Nobody has a task listen to a channel that they cannot open.
--
-- Expand only: the version before neither reads nor writes the column.
alter table cowork_chat_accounts add column sees_rooms jsonb not null default '{}' check (jsonb_typeof(sees_rooms) = 'object');
