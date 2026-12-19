-- AGT-7: the model a person chose for an Ask the agent chat (apps/platform-api/src/specs/agent-chat/models.ts).
--
-- - spec_agent_chats.model_connection and model_id: the shared AI connection (its slug, as the organisation's AI
--   settings name it; a workspace's runner calls it `org-<slug>`) and one of its models. Both null: the default, the
--   organisation's default shared connection and its model, as before. The pair is checked against the models the
--   project's agent may use when it is set, and again at each turn.
-- - spec_agent_chat_messages.model_fallback: an answer whose chat named a model that was no longer offered or allowed
--   when its turn started; the default answered instead, and the chat says so on the answer.
--
-- New columns without a default, and one with a constant default, so no row is rewritten. The release before this one
-- never reads or writes them.
alter table spec_agent_chats add column if not exists model_connection text;
alter table spec_agent_chats add column if not exists model_id text;
alter table spec_agent_chats add constraint spec_agent_chats_model_check check (
  (model_connection is null) = (model_id is null)
  and (model_connection is null or char_length(model_connection) between 1 and 40)
  and (model_id is null or char_length(model_id) between 1 and 200)
);
alter table spec_agent_chat_messages add column if not exists model_fallback boolean not null default false;
