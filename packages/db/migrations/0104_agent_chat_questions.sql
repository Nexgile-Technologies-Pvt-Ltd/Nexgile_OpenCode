-- GRN-2: the agent asks the person questions in a Questions card.
--
-- spec_agent_chat_messages.questions: an answer's card, as the Specs tool `ask_questions` of the chat turn stored it
-- (platform-client's AgentChatQuestions: up to 8 questions of at most 500 characters, each multiple choice with 2 to 6
-- options of at most 200 characters, or free text). Kept on an answer that ended `done` only; null on every other
-- message. 120,000 characters of JSON hold the largest card even when its text is written as \u0001.
--
-- spec_agent_chat_messages.answers: on the person's message that answered or skipped a card, the answers as given
-- (AgentChatAnswers: the card's answer id, skipped, up to 8 answers of at most 2,000 characters, a note of at most
-- 2,000), for the card's read-only state; the message's text is what the agent reads. Null on every other message.
-- A card is answered once: the chat's row lock orders the sends, and only a card that is the chat's last message
-- takes answers (apps/platform-api/src/specs/agent-chat/service.ts).
--
-- Never logged or audited, like the text. Additive: two nullable columns.
alter table spec_agent_chat_messages
  add column questions jsonb check (questions is null or (jsonb_typeof(questions) = 'array' and length(questions::text) <= 120000)),
  add column answers jsonb check (answers is null or (jsonb_typeof(answers) = 'object' and length(answers::text) <= 120000)),
  add constraint spec_agent_chat_messages_questions_role_check check (questions is null or role = 'agent'),
  add constraint spec_agent_chat_messages_answers_role_check check (answers is null or role = 'person');
