-- PLT-10 M4: the activity feed every member of an organisation reads (apps/platform-api/src/audit/activity.ts).
--
-- One row per successful catalogue event that has an `activity` entry (written by AuditSink in the same transaction
-- as the change and its audit row) and per runner event PLT-15 delivers for thread.finished, thread.failed and
-- task.finished. `summary` holds display fields only (a title of at most 200 characters, counts), checked against
-- the verb's schema; never message or tool content. Not chained and not exported; deleted after
-- PLATFORM_ACTIVITY_RETENTION_DAYS by the daily audit.retention job.
--
-- `visibility`: `org` rows are visible to every member; `resource` rows only to people the visibility rule of their
-- `object_type` admits (registerActivityVisibility), applied inside the list query, so a page is always full.

create table activity_events (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  occurred_at timestamptz not null default now(),
  actor_type text not null check (actor_type in ('user', 'api_token', 'runner', 'system', 'webhook', 'anonymous', 'operator')),
  actor_id text,
  verb text not null,
  object_type text not null,
  object_id text not null,
  workspace_id uuid,
  visibility text not null check (visibility in ('org', 'resource')),
  summary jsonb not null default '{}'
);
create index activity_events_org_time_idx on activity_events (org_id, occurred_at desc, id desc);
create index activity_events_org_workspace_time_idx on activity_events (org_id, workspace_id, occurred_at desc) where workspace_id is not null;
alter table activity_events enable row level security;
alter table activity_events force row level security;
create policy org_isolation on activity_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
