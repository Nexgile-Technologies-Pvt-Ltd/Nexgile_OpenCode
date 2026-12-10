-- WEB-16: hosted source sign-ins (apps/platform-api/src/modules/source-sign-ins).
--
-- One row per OAuth sign-in a workspace's runner started for a person (`POST /internal/v1/runner/source-sign-ins`,
-- before the browser tab opens the provider's page): the SHA-256 of its `state` (never the state), the engine's flow
-- id, the source's slug and who started it. The organisation and workspace come from the runner's credential. The
-- hosted callback (`GET /api/v1/oauth/source-callback`) finds the row by the hash of the state it receives, before it
-- knows the organisation (`Db.system('source_sign_in.lookup')`, SYSTEM_DB_USES.md), and marks it consumed in the same
-- statement, so a link works once. A row lives at most 10 minutes; the daily `source_sign_ins.sweep` deletes rows a
-- day after they expired. No code, token or provider answer is stored here.

create table source_sign_ins (
  state_hash bytea primary key check (length(state_hash) = 32),
  org_id uuid not null references organizations(id),
  workspace_id uuid not null references workspaces(id),
  user_id uuid not null references users(id),
  flow_id text not null check (length(flow_id) between 1 and 100),
  source_slug text not null check (length(source_slug) between 1 and 100),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);
-- The pending sign-ins of a workspace (at most 20 at once), and the sweep.
create index source_sign_ins_org_workspace_pending_idx on source_sign_ins (org_id, workspace_id, expires_at) where consumed_at is null;
create index source_sign_ins_expires_at_idx on source_sign_ins (expires_at);
alter table source_sign_ins enable row level security;
alter table source_sign_ins force row level security;
create policy org_isolation on source_sign_ins
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
