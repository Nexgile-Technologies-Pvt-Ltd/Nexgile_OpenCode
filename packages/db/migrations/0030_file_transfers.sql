-- WEB-14: large files between a person's browser and their workspace's runner, through object storage
-- (apps/platform-api/src/modules/file-transfers).
--
-- One row per transfer. An `upload` is created by the person's browser (the public route) with a `workspace_upload`
-- object; it turns `stored` when storage.verify makes the object ready, and `claimed` when the runner wrote the file
-- into the workspace (the object is then deleted, so `object_id` goes null). A `download` is created by the runner
-- for the person who asked; the runner sends the file in parts into a multipart upload (`upload_object_id` is the id
-- the object will get, `upload_id` the storage service's upload), and the download turns `stored` once the parts
-- are joined into its `workspace_download` object (`object_id`). `failed`: the object was rejected or the parts did
-- not make the file; `expired`: a day passed (file-transfers.sweep, which also drops the parts of an expired download).
--
-- `file_name` is the person's file name (it never reaches a log line, a metric or the audit log); `workspace_path`
-- is where the runner wrote an upload. Rows are deleted 30 days after they were created, and with their workspace
-- once it is deleted.

create table file_transfers (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  workspace_id uuid not null references workspaces(id),
  direction text not null check (direction in ('upload', 'download')),
  object_id uuid references objects(id) on delete set null,
  requested_by uuid not null references users(id),
  file_name text not null check (length(file_name) between 1 and 255),
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 bytea check (sha256 is null or length(sha256) = 32),
  state text not null check (state in ('awaiting_upload', 'stored', 'claimed', 'failed', 'expired')),
  workspace_path text check (length(workspace_path) <= 4096),
  upload_object_id uuid,
  upload_id text check (length(upload_id) <= 1024),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  expires_at timestamptz not null,
  check (direction = 'download' or (upload_object_id is null and upload_id is null)),
  check ((upload_id is null) or (upload_object_id is not null))
);
create index file_transfers_org_workspace_state_idx on file_transfers (org_id, workspace_id, state);
create index file_transfers_workspace_state_idx on file_transfers (workspace_id, state);
create index file_transfers_requester_idx on file_transfers (org_id, requested_by, created_at) where direction = 'upload';
create index file_transfers_object_idx on file_transfers (object_id) where object_id is not null;
create index file_transfers_created_at_idx on file_transfers (created_at);
alter table file_transfers enable row level security;
alter table file_transfers force row level security;
create policy org_isolation on file_transfers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
