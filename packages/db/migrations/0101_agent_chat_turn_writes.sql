-- AGT-2.3: what an Ask the agent answer's turn wrote through the Specs tools, counted as it writes.
--
-- spec_agent_chat_messages.turn_writes: { "suggestions": n, "comments": n, "documents": { "<document id>": n } }, the
-- suggestions and comments the turn made and the documents they are in. A write reserves its place here under the
-- answer's row lock before it is made, and gives it back when it fails, so that the per-turn limits
-- (SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN, SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN, SPECS_AGENT_CHAT_COMMENTS_PER_TURN) hold
-- when the agent calls its tools in parallel (apps/platform-api/src/mcp/agent-turn.ts). Null until the turn's first
-- write, and for every question. Ids and counts only: at most a few hundred documents' ids fit in 32,000 characters.
--
-- Additive: one nullable column.
alter table spec_agent_chat_messages
  add column turn_writes jsonb check (turn_writes is null or (jsonb_typeof(turn_writes) = 'object' and length(turn_writes::text) <= 32000));
