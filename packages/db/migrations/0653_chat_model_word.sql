-- TIM-2 (#2262): a chat with the project's agent has Recommended, Strong or Quick in place of the name of a model
-- (docs/cloud/organisation-ai.md, "Models for hard and for simple work").
--
-- - spec_agent_chats.model_word: the word that its person chose. Null: nobody chose, which works as Recommended. It stands beside model_connection
--   and model_id (0134): a chat with a named model keeps it, and the name counts where both are there (the release before this one sets a name and
--   leaves the word).
-- - spec_agent_chat_messages.answer_model: how an answer came to its model: the word, the kind of work, the connection and the model that the word
--   stood for, and what was different (a stand-in, another model than before). Names only, no text of a person or of a model. Null: no word stood
--   for its model.
-- - agent_jobs.answer_model: the same for a draft and any other job whose word (model_word, 0503) stood for a model.
--
-- Expand only: new columns that the release before this one leaves alone. The checks are validated after they are added, so no row is read under the
-- lock that stops everybody.
alter table spec_agent_chats add column model_word text;
alter table spec_agent_chats add constraint spec_agent_chats_model_word_check check (model_word in ('recommended', 'strong', 'quick')) not valid;
alter table spec_agent_chats validate constraint spec_agent_chats_model_word_check;

alter table spec_agent_chat_messages add column answer_model jsonb;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_answer_model_check
  check (answer_model is null or (jsonb_typeof(answer_model) = 'object' and length(answer_model::text) <= 2000)) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_answer_model_check;

alter table agent_jobs add column answer_model jsonb;
alter table agent_jobs add constraint agent_jobs_answer_model_check
  check (answer_model is null or (jsonb_typeof(answer_model) = 'object' and length(answer_model::text) <= 2000)) not valid;
alter table agent_jobs validate constraint agent_jobs_answer_model_check;
