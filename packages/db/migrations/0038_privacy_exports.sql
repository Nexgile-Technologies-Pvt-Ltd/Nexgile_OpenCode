-- OPS-07 M2: data exports (apps/platform-api/src/privacy/exports.ts, docs/privacy/data-inventory.md).
--
-- `data_exports` holds one row per export: an organisation's (`kind 'org'`, requested by an owner or admin through
-- `POST /api/v1/orgs/:orgId/exports`) or a person's own (`kind 'personal'`, `POST /api/v1/me/export`). The
-- `privacy.export` job builds the archive, stores it as PLT-17's `export` or `personal_export` object and marks the row
-- `ready` with the object's id, its file name, its size and when it expires (7 days, the classes' retention); `failed`
-- keeps a short reason, never a secret. Once the archive expired, the retention job marks the row `expired` (no object:
-- storage.sweep deletes it). The rows of an organisation are visible in its `withOrg` (`org_isolation`); a person's own
-- rows have no `org_id` and are visible only through `withUser` of their owner outside any organisation (`user_own`),
-- as their objects are (0016). The retention job deletes a row 30 days after it was made.

create table data_exports (
  id uuid primary key,
  kind text not null check (kind in ('org', 'personal')),
  org_id uuid references organizations(id) on delete cascade,
  owner_user_id uuid references users(id) on delete cascade,
  -- Who asked: the only person the download link is issued to.
  requested_by uuid references users(id) on delete set null,
  status text not null default 'queued' check (status in ('queued', 'running', 'ready', 'failed', 'expired')),
  -- The archive (`objects.id`); no foreign key: the object is deleted by storage.sweep when it expires.
  object_id uuid,
  file_name text check (length(file_name) <= 255),
  size_bytes bigint check (size_bytes >= 0),
  -- What the archive holds, by part ({ "members": 3, "workspaces": 2, "sessions": 5, ... }), as its manifest says.
  counts jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object' and pg_column_size(counts) <= 16384),
  error text check (length(error) <= 500),
  created_at timestamptz not null,
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz,
  check ((kind = 'org') = (org_id is not null)),
  check ((kind = 'personal') = (owner_user_id is not null)),
  check ((status = 'ready') = (object_id is not null)),
  check ((status in ('ready', 'expired')) = (expires_at is not null))
);
create index data_exports_org_idx on data_exports (org_id, created_at desc) where org_id is not null;
create index data_exports_owner_idx on data_exports (owner_user_id, created_at desc) where owner_user_id is not null;
create index data_exports_created_idx on data_exports (created_at);
alter table data_exports enable row level security;
alter table data_exports force row level security;
create policy org_isolation on data_exports
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy user_own on data_exports
  using (org_id is null and nullif(current_setting('app.org_id', true), '') is null
    and owner_user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (org_id is null and nullif(current_setting('app.org_id', true), '') is null
    and owner_user_id = nullif(current_setting('app.user_id', true), '')::uuid);

-- A person's own export job (`privacy.export`, no organisation, `payload.user_id` theirs) is visible in their
-- `Db.withUser`, so `POST /api/v1/me/export` makes it in the transaction of its row: the queue's insert names
-- `dedupe_key` as its conflict arbiter, which PostgreSQL checks against the select policies too. Nothing else of `jobs`
-- is visible there.
create policy user_own_export_job on jobs for select
  using (org_id is null and nullif(current_setting('app.org_id', true), '') is null
    and kind = 'privacy.export' and payload ->> 'user_id' = nullif(current_setting('app.user_id', true), ''));
