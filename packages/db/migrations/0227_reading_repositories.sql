-- RPO-5.1 (#975): repositories an agent opens on demand, for a project of more repositories than an agent workspace
-- checks out (docs/cloud/code-index.md, "Repositories opened on demand").
--
-- spec_project_repositories.agent_reads: what a project admin chose for the repository, null while nobody did. An agent
-- workspace keeps five repositories checked out: first the ones chosen `kept_open`, then the ones nobody chose for, in
-- the order they were connected. Every other one is opened when it is needed, as one chosen `when_needed` always is.
--
-- workspace_repositories.reading: the row is of a repository the workspace may open, not one it checks out. The release
-- before this one reads such a row as a repository to check out: a workspace that starts while both releases run clones
-- it, and lets go of it when its list is read again. reading_state: what the runner last said of it (state, an error
-- code, how long the opening took, its size, commit and files, and when; at most 2,000 characters), null until it did.
--
-- spec_agent_chat_messages.code_read, on an answer: how many repositories the turn could read at once, how many could
-- be opened, and those it opened with how far each is (names, commits and codes, at most 25; never a file).
--
-- Expand only. The new columns are nullable or have a constant default (metadata only). The checks allow every existing
-- row, so they are added `not valid` and validated afterwards, a scan that lets reads and writes go on.
alter table spec_project_repositories add column agent_reads text;
alter table spec_project_repositories add constraint spec_project_repositories_agent_reads_check
  check (agent_reads in ('kept_open', 'when_needed')) not valid;
alter table spec_project_repositories validate constraint spec_project_repositories_agent_reads_check;

alter table workspace_repositories
  add column reading boolean not null default false,
  add column reading_state jsonb;
alter table workspace_repositories add constraint workspace_repositories_reading_state_check
  check (reading_state is null or (jsonb_typeof(reading_state) = 'object' and length(reading_state::text) <= 2000)) not valid;
alter table workspace_repositories validate constraint workspace_repositories_reading_state_check;

alter table spec_agent_chat_messages add column code_read jsonb;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_code_read_check
  check (code_read is null or (jsonb_typeof(code_read) = 'object' and length(code_read::text) <= 32000)) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_code_read_check;
