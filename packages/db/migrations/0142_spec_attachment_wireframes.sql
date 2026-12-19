-- UX-1: a wireframe the chat agent wrote for a requirement (`propose_wireframe`) is an HTML prototype of its document,
-- stored by the server, one attachment per version. `wireframe_id` is the id of its first version's attachment and
-- `wireframe_version` its number (1, 2, ...); both are null for every other attachment. Expand only: two nullable
-- columns a release before UX-1 never writes, a check both are set or neither, and a unique partial index so two
-- versions of one wireframe never take the same number. The table is the attachments' metadata (one short row per
-- file), so the new index builds quickly under the file's 5 s lock_timeout; its rows already have the
-- `platform_roles` policy of 0066.
alter table spec_attachments add column wireframe_id uuid;
alter table spec_attachments add column wireframe_version integer;
alter table spec_attachments add constraint spec_attachments_wireframe_check
  check ((wireframe_id is null) = (wireframe_version is null) and (wireframe_version is null or wireframe_version between 1 and 20));
create unique index spec_attachments_wireframe_version on spec_attachments (org_id, wireframe_id, wireframe_version) where wireframe_id is not null;
