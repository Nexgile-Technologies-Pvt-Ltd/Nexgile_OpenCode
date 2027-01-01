-- DPH-8 (#2243): what the agent took from pictures and notes before it writes (docs/specs/ask-the-agent.md, "From a picture").
--
-- spec_agent_chat_messages.taken: the lists of an answer (packages/platform-client/src/schemas/specs-taken.ts), a line for each field,
-- button, column, state, message and number of a picture and for each thing that notes say; the person strikes lines and adds others with
-- the answers to its questions. requirement_sources.part: of a source that is a picture, the part of it that the criterion comes from: its kind, its name and where
-- it is. Expand only: nullable columns.
alter table spec_agent_chat_messages add column taken jsonb check (taken is null or jsonb_typeof(taken) = 'array');
alter table requirement_sources add column part jsonb check (part is null or (jsonb_typeof(part) = 'object' and kind in ('knowledge', 'attachment', 'frame')));
