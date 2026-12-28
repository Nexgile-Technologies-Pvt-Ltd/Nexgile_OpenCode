-- CHT-6 (#1988): somebody tries an agent of a draft by talking to it (0366, docs/agents/try-a-draft.md). A message is a try for each model that
-- answers it, and the tries of one message are a group, as before.
--
-- studio_tries.chat_id: the conversation: the id of the first try of its first message. That try can be deleted before the others, because each
-- goes 30 days after it was started, so this is no reference. chat_turn: the number of the message in it, from 1. Both are empty for every other
-- try. chat_title_encrypted: the first words of the message, for the list, encrypted with the organisation's key. Only the first try of a
-- message has them.
--
-- Expand only: three columns that may be empty. Their index is in 0507.

alter table studio_tries add column chat_id uuid;
alter table studio_tries add column chat_turn integer;
alter table studio_tries add column chat_title_encrypted bytea;
alter table studio_tries add constraint studio_tries_chat_check
  check ((chat_id is null) = (chat_turn is null) and (chat_id is null or (start_kind = 'agent' and chat_turn >= 1)) and (chat_title_encrypted is null or chat_id is not null) and octet_length(chat_title_encrypted) <= 8192) not valid;
alter table studio_tries validate constraint studio_tries_chat_check;
