-- PLT-17 M2: stored objects (apps/platform-api/src/modules/storage) and each organisation's counted bytes.
--
-- `objects`: one row per object in object storage. The key is built from ids only (`orgs/<org_id>/<class>/<id>`, or
-- `users/<owner_user_id>/personal_export/<id>`), never from the file name, which is kept here (cleaned) and only used
-- in Content-Disposition. `bucket` is the role (`objects` or `exports`), not the bucket's name. `sha256` is the hash
-- the uploader declared (checked by storage.verify) or the one computed for a server upload; `version_id` and `etag`
-- are what storage.verify checked, and downloads are pinned to that version.
--
-- `personal_export` (OPS-07) is the one class that belongs to a person instead of an organisation: its rows have no
-- org_id and are visible only through `Db.withUser(owner_user_id)` (the `user_own` policy, outside withOrg), so no
-- organisation route ever lists them.
--
-- `storage_usage`: the bytes of each organisation's counted objects (pending, verifying and ready objects of classes
-- that count toward the quota). Its row is locked (`for update`) by the quota check and changed in the same
-- transaction as each state change; the daily storage.usage job recomputes it.

create table objects (
  id uuid primary key,
  org_id uuid references organizations(id),
  owner_user_id uuid references users(id),
  class text not null check (class ~ '^[a-z_]{1,40}$'),
  bucket text not null check (bucket in ('objects', 'exports')),
  key text not null unique check (length(key) <= 512),
  workspace_id uuid,
  owner_ref text check (length(owner_ref) <= 200),
  file_name text not null check (length(file_name) between 1 and 255),
  content_type text not null check (length(content_type) <= 255),
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 bytea check (sha256 is null or length(sha256) = 32),
  version_id text check (length(version_id) <= 1024),
  etag text check (length(etag) <= 200),
  state text not null check (state in ('pending', 'verifying', 'ready', 'rejected', 'deleting')),
  reject_reason text check (reject_reason in ('size_mismatch', 'type_mismatch', 'checksum_mismatch', 'missing', 'verify_timeout')),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  expires_at timestamptz,
  constraint objects_personal_export_has_no_org check ((org_id is null) = (class = 'personal_export')),
  constraint objects_personal_export_has_owner check (class <> 'personal_export' or owner_user_id is not null)
);
create index objects_org_class_state_idx on objects (org_id, class, state);
create index objects_expires_at_idx on objects (expires_at) where expires_at is not null;
create index objects_owner_user_idx on objects (owner_user_id) where owner_user_id is not null;
create index objects_workspace_idx on objects (org_id, workspace_id) where workspace_id is not null;
alter table objects enable row level security;
alter table objects force row level security;
create policy org_isolation on objects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy user_own on objects
  using (org_id is null and nullif(current_setting('app.org_id', true), '') is null
    and owner_user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (org_id is null and nullif(current_setting('app.org_id', true), '') is null
    and owner_user_id = nullif(current_setting('app.user_id', true), '')::uuid);

create table storage_usage (
  org_id uuid primary key references organizations(id),
  bytes bigint not null default 0 check (bytes >= 0),
  updated_at timestamptz not null default now()
);
alter table storage_usage enable row level security;
alter table storage_usage force row level security;
create policy org_isolation on storage_usage
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
