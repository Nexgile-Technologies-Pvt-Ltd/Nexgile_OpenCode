-- TIM-1 (#2261): a request to write goes on over several parts of its answer, and what it wrote stays (docs/specs/ask-the-agent.md, "Longer work").
--
-- spec_agent_chat_messages.work: null for an answer that has only the time of one turn. Else how the work stands: which part runs, until when it may go
-- on, what it may cost and what the parts before this one cost, why it ended. work_beat_at: when the server that holds the answer said last that it does.
-- One that says nothing for a while is gone, and another one goes on with the next part.
-- written_pages: the pages that the answer writes, each with the titles that the agent planned and those it handed in. Titles only, no text.
--
-- org_agent_limits.request_usd: what one request may cost with all its parts, in US dollars. Null: the service's own number.
--
-- Expand only: new columns that the release before this one leaves alone. It ends such an answer as it ends any other.
alter table spec_agent_chat_messages
  add column work jsonb check (work is null or (jsonb_typeof(work) = 'object' and length(work::text) <= 64000)),
  add column work_beat_at timestamptz,
  add column written_pages jsonb check (written_pages is null or (jsonb_typeof(written_pages) = 'array' and jsonb_array_length(written_pages) <= 30 and length(written_pages::text) <= 512000));

alter table org_agent_limits
  add column request_usd numeric(10, 2) check (request_usd > 0);
