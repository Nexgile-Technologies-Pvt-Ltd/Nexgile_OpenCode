-- AGT-3.1: the skills of an Ask the agent message (SSK-1's project skills: spec_documents of kind 'skill').
--
-- spec_agent_chat_messages.skill_ids: on a person's question, the skill they chose for it (at most one, the "/"
-- menu); on an answer, that one once the turn gave it to the agent, then each skill the agent read with the Specs tool
-- read_skill during the turn, in the order they were first used, at most 20
-- (apps/platform-api/src/specs/agent-chat/skills.ts). Ids only: the API names
-- the skills as they are now, and a skill deleted since stays recorded (AGT-5's history and the usage counts read them).
--
-- A new column with a constant default is metadata only (no rewrite); every existing message gets an empty list. The
-- check allows every existing row, so it is added `not valid` and validated afterwards, a scan that lets reads and
-- writes go on. The release before this one never reads or writes the column, and inserts that leave it out get the
-- default.
alter table spec_agent_chat_messages add column if not exists skill_ids uuid[] not null default '{}';
alter table spec_agent_chat_messages drop constraint if exists spec_agent_chat_messages_skill_ids_check;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_skill_ids_check check (cardinality(skill_ids) <= 20) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_skill_ids_check;
