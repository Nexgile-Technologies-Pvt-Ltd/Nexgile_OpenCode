-- A spec's document that somebody changed in the repository (SPC-13, docs/specs/repository.md#in-the-web-app). Before, the
-- spec's page said so only once an import was previewed or an export was refused: until then it said "In sync with main",
-- however long ago somebody had changed the file there.
--
-- `changed_there_commit_sha`: the commit of the default branch at which a push left another text than `base_markdown` at the
-- document's path; null when nobody did, and again as soon as both sides agree on a text.
alter table spec_sync_states add column changed_there_commit_sha text;
alter table spec_sync_states add constraint spec_sync_states_changed_there_commit_sha_check
  check (changed_there_commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$') not valid;
alter table spec_sync_states validate constraint spec_sync_states_changed_there_commit_sha_check;
