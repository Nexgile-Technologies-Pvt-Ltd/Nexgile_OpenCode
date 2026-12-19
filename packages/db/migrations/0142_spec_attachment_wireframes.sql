-- UX-1: a wireframe the chat agent wrote for a requirement (`propose_wireframe`) is an HTML prototype of its document,
-- stored by the server, one attachment per version. `wireframe_id` is the id of its first version's attachment and
-- `wireframe_version` its number (1, 2, ...); both are null for every other attachment. Expand only: two nullable
-- columns a release before UX-1 never writes and a check both are set or neither. The unique partial index that keeps
-- two versions of one wireframe from taking the same number is built concurrently in
-- 0147_wireframe_and_answers_thread_indexes.sql (no transaction), not here: a plain build would block the table's
-- writes (#803). The table's rows already have the `platform_roles` policy of 0066.
alter table spec_attachments add column wireframe_id uuid;
alter table spec_attachments add column wireframe_version integer;
alter table spec_attachments add constraint spec_attachments_wireframe_check
  check ((wireframe_id is null) = (wireframe_version is null) and (wireframe_version is null or wireframe_version between 1 and 20));
