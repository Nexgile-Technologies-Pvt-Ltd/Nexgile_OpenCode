-- EDT-8: thumbs up or down when a comment thread an agent started is resolved, as feedback on the agent
-- (apps/platform-api/src/specs/comments.ts).
--
-- spec_comment_threads.agent_rating: 'up' (the agent's comment was useful) or 'down' (it was not), given by the person
-- who resolved the thread (rated_by, rated_at); null when nobody rated it (skipped, a thread a person started, or one
-- resolved before EDT-8). A thread holds one rating: rating it again when it is resolved again replaces it, and
-- reopening it keeps it.
-- rated_skill_ids: the skills of the Ask the agent answer that wrote the thread's first comment (AGT-3's
-- spec_agent_chat_messages.skill_ids of the answer its sourceRef names), copied when the thread is rated, so the
-- Skills page's counts per skill and month keep them after the person deletes the chat. Ids only, at most 20; empty
-- for an agent job's comment or an answer that used no skill.
--
-- Additive: new nullable columns and one with a constant default are metadata only (no rewrite). The checks allow
-- every existing row, so they are added `not valid` and validated afterwards, a scan that lets reads and writes go on.
-- The release before this one never reads or writes the columns. A person who deletes their account is set to null
-- in rated_by (OPS-07: "Deleted user"); the rating stays with the organisation.
alter table spec_comment_threads add column if not exists agent_rating text;
alter table spec_comment_threads add column if not exists rated_by uuid references users(id) on delete set null;
alter table spec_comment_threads add column if not exists rated_at timestamptz;
alter table spec_comment_threads add column if not exists rated_skill_ids uuid[] not null default '{}';
alter table spec_comment_threads drop constraint if exists spec_comment_threads_agent_rating_check;
alter table spec_comment_threads add constraint spec_comment_threads_agent_rating_check
  check ((agent_rating is null or agent_rating in ('up', 'down')) and (agent_rating is null) = (rated_at is null) and cardinality(rated_skill_ids) <= 20) not valid;
alter table spec_comment_threads validate constraint spec_comment_threads_agent_rating_check;
