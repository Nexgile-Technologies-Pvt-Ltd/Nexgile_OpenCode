-- JSY-2.2 (#1091): sending changes of work items to their Jira tickets (apps/platform-api/src/trackers/send, docs/specs/jira.md).
--
-- tracker_writers: the token of a Jira connection that may write, apart from the one that reads. It is encrypted with the
-- organisation's key, only the sender uses it, and it goes with the connection.
--
-- tracker_sync: `sending`: `on`, or `off` for a test, which shows what would be sent. `statuses` has the status of Jira that
-- a person chose for one here ({state: id}). `new_tickets` is the rule by which tickets become work items ({on, types,
-- labels}), for tickets made since `new_since`. One job sends for a project at a time: `send_by` is that job's turn, and
-- before `send_at` no other one sends, because this one is at it or Jira asked to wait. `send_problem` says why nothing
-- gets through, `sent_at` when Jira last took a change. `making`: the tickets that are being made of work items ({item: {at,
-- title, ticket}}, with a digest of the title), so that one whose answer was lost finds its item and none is made twice.
--
-- tracker_links: `sent_version` and `sent_seen` are the version of the item and the digest of the ticket that were compared
-- last; a pair with others is looked at again. `send_problems`: what Jira did not take, by field. `starts`: the ticket was
-- just made of the item, and gets what Jira sets later on, too, before anything of it counts.
--
-- tracker_items.item_made_at: when the rule made a work item of the ticket, so that it makes no second one when that is deleted.
--
-- Tenant convention as in 0226. Expand only: a new table, and new columns that are null or have a constant default.
create table tracker_writers (
  org_id uuid not null references organizations (id) on delete cascade,
  connection_id uuid not null,
  credential bytea not null check (octet_length(credential) <= 16384),
  expires_at timestamptz,
  set_by uuid references users (id) on delete set null,
  set_at timestamptz not null,
  primary key (org_id, connection_id),
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete cascade
);
create index tracker_writers_set_by on tracker_writers (set_by) where set_by is not null;
alter table tracker_writers enable row level security;
alter table tracker_writers force row level security;
create policy org_isolation on tracker_writers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on tracker_writers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on tracker_writers as permissive for select to nexgile_backup using (true);

alter table tracker_sync
  add column sending text not null default 'off' check (sending ~ '^[a-z][a-z0-9_]{0,39}$'),
  add column statuses jsonb not null default '{}'::jsonb check (jsonb_typeof(statuses) = 'object' and octet_length(statuses::text) <= 4096),
  add column new_tickets jsonb not null default '{}'::jsonb check (jsonb_typeof(new_tickets) = 'object' and octet_length(new_tickets::text) <= 32768),
  add column new_since timestamptz,
  add column making jsonb not null default '{}'::jsonb check (jsonb_typeof(making) = 'object' and octet_length(making::text) <= 65536),
  add column send_at timestamptz,
  add column send_by uuid,
  add column send_problem text check (send_problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  add column sent_at timestamptz;

alter table tracker_links
  add column sent_version integer,
  add column sent_seen bytea check (octet_length(sent_seen) = 16),
  add column send_problems jsonb not null default '[]'::jsonb check (jsonb_typeof(send_problems) = 'array' and octet_length(send_problems::text) <= 32768),
  add column starts boolean not null default false;

alter table tracker_items add column item_made_at timestamptz;
