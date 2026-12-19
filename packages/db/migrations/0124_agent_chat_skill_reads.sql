-- SSK-2.2: the skill versions an Ask the agent turn has read, for skill rules.
--
-- spec_agent_chat_messages.skill_reads, on an answer: { "<skill id>": <revision>, ... }, the revision of each skill
-- (SSK-1's project skills: spec_documents of kind 'skill') the turn's agent read whole with the Specs tool read_skill,
-- or was given in the turn's prompt (the writing rules of the document the question is about). A write of the turn to
-- a kind of item with rules (suggest_spec_change and the propose_ tools) is refused with rules_not_read while a skill
-- tied to that kind is missing here or holds an older revision than the skill's current one
-- (apps/platform-api/src/mcp/turn-rules.ts). Ids and revisions only, never a skill's text; at most one entry per skill
-- of the project (200), bounded like turn_writes (0101). Null: the turn read none.
--
-- A new nullable column without a default is metadata only (no rewrite). The check allows every existing row (all
-- null), so it is added `not valid` and validated afterwards, a scan that lets reads and writes go on. The release
-- before this one never reads or writes the column.
alter table spec_agent_chat_messages add column if not exists skill_reads jsonb;
alter table spec_agent_chat_messages drop constraint if exists spec_agent_chat_messages_skill_reads_check;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_skill_reads_check
  check (skill_reads is null or (jsonb_typeof(skill_reads) = 'object' and length(skill_reads::text) <= 32000)) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_skill_reads_check;
