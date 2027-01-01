-- USE-4 (#2468): questions for a number of the organisation in a chat program (docs/cloud/chat-programs.md, "Ask for a number").
--
-- cowork_chat_rooms.shows_data: whether an answer about the sources of the organisation is shown in the channel, with what each person who is in it may see. False: whoever asks there
-- gets it alone, in their own chat with the bot.
-- cowork_chat_messages of the kind `data` are the questions. Their content names who asked, and where; nothing of an answer is in it.
--
-- Expand only: a column with a constant default.
alter table cowork_chat_rooms add column shows_data boolean not null default true;
