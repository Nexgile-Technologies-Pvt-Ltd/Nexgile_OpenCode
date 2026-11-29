-- PLT-10 M3: searching and exporting the audit log (apps/platform-api/src/audit/search.ts and export-stream.ts).
--
-- 1. `audit.list` filtered by one action answers from this index, newest first, within one organisation (the
--    1,000,000-row target of PLT-10). Without an action filter it uses audit_events_org_id_occurred_at_idx (0001).
--    The build takes a write lock on audit_events for as long as it runs (each file runs in one transaction).
-- 2. `audit_export_locks`: one export at a time per organisation. A running export holds its organisation's row
--    and refreshes `heartbeat_at` with every page it reads; it deletes the row when the download ends, is cancelled or
--    fails. A row whose heartbeat is older than a minute belongs to a server that stopped (crash, deploy) and is taken
--    over by the next export. A row rather than pg_try_advisory_lock: the request role reads in short transactions
--    (`Db.withOrg`) and never holds a session of its own, and an export runs for minutes.

create index audit_events_org_action_idx on audit_events (org_id, action, occurred_at desc, id desc);

create table audit_export_locks (
  org_id uuid primary key references organizations(id) on delete cascade,
  export_id uuid not null,
  format text not null check (format in ('jsonl', 'csv')),
  started_at timestamptz not null default now(),
  heartbeat_at timestamptz not null default now()
);
alter table audit_export_locks enable row level security;
alter table audit_export_locks force row level security;
create policy org_isolation on audit_export_locks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
grant select, insert, update, delete on audit_export_locks to nexgile_app;
