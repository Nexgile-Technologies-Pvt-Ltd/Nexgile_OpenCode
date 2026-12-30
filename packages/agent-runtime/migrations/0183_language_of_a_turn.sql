-- 0183_language_of_a_turn: in which language a person wrote a message to an agent, so that the runs of a language are found (SEE-2, #2195).
-- docs/agents/console.md#finding-runs
--
-- A program tells it from the small words of the message when it comes in. The message itself is encrypted, and nothing opens it for this. Null: it was
-- too short to tell, or it is from before this column.
alter table conversation_turns add column language text check (language ~ '^[a-z]{2}$');
