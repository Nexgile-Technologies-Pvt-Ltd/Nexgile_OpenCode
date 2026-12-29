-- QAL (#1865): somebody who may open few of a project's repositories can ask the agent again (docs/specs/ask-the-agent.md).
--
-- spec_agent_chat_messages.repositories_not_read holds the repositories that an answer did not read for the person. When it was made (0148) an
-- agent workspace held five of them, and 20 were enough. A project has up to 200 now, and the agent knows of all: with more than 20 that the person
-- may not open, the check refused the row, and every question of that person ended in an error. The number is that of the repositories of a project
-- (PROJECT_REPOSITORIES_MAX).
--
-- Only wider: the release before this one writes at most what the old check let through.
alter table spec_agent_chat_messages drop constraint spec_agent_chat_messages_repositories_not_read_check;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_repositories_not_read_check
  check (repositories_not_read is null or (jsonb_typeof(repositories_not_read) = 'array' and jsonb_array_length(repositories_not_read) <= 200)) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_repositories_not_read_check;
