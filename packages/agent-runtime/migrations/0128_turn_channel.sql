-- 0128_turn_channel: the chat program over which a message to an agent came, such as `slack` (CHN, #1963). Null: the person wrote it in the Console, or a
-- program did. Whoever writes in a chat program has no card of the Console before their eyes, so an approval that their message asks for is told at once.
alter table conversation_turns add column channel text;
