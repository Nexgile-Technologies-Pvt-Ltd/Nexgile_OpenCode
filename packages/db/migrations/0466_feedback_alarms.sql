-- BTN-4 (#1929): alarms from production become feedback, once (apps/platform-api/src/feedback/alarms/,
-- docs/specs/feedback.md#alarms-from-production).
--
-- feedback_alarm_addresses: the address a project's monitoring posts its alarms to, at most one for a project. The address
-- holds a secret (`nfa_…`: the organisation's id, 16 bytes, then 24 random bytes), of which only the SHA-256 is kept and the
-- last four characters (`ends`), to tell two addresses apart. The organisation's id in front lets a secret be looked up inside
-- its own organisation only. A new address replaces the row's secret, and the old one ends at once. `last_heard_at` and
-- `last_heard_from`: when the last alarm came and from which tool, never an IP address.
--
-- feedback_alarms: what an item of the source `alarm` has besides. `fingerprint` says which alarm it is (SHA-256; null for
-- "Many alarms at once", whose alarms stand in `others`: `{ alarms: [{ f, t, s, n, a }], more: [f] }`, fingerprint, title,
-- state, count and last time). `state`, `began_at`, `resolved_at`: as the tool says it. `back_at`: when it last came again
-- after it was over. `minutes`: how often it came in each of the 60 minutes up to `minutes_to`, the oldest first.
-- `message_ids`: digests of the sender's own ids of its last messages, so that one sent again after a lost answer is not counted
-- twice. `follows`: the item of the same alarm that was quiet for more than a week. `closed_by_alarm`: nobody worked on the
-- item, so it was closed when the alarm was over. `merges`: the pull requests that were merged shortly before it began and
-- touch its service, looked up at `looked_at`. `theme_asked_at`: when its theme was last looked at because of it. Nothing here
-- names a person, a server or a credential (alarms/hide.ts).
--
-- feedback_items: the source `alarm` and the submitter kind `monitoring` (`{ kind, tool }`).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. An address goes with its project, an alarm with its item. Expand
-- only: two new tables, wider checks.

create table feedback_alarm_addresses (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  ends text not null check (char_length(ends) = 4),
  enabled boolean not null default true,
  made_by uuid references users(id) on delete set null,
  made_at timestamptz not null default now(),
  last_heard_at timestamptz,
  last_heard_from text check (last_heard_from in ('alertmanager', 'grafana', 'sentry', 'datadog', 'pagerduty', 'own')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, project_id),
  unique (org_id, secret_hash),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index feedback_alarm_addresses_made_by_idx on feedback_alarm_addresses (made_by) where made_by is not null;
alter table feedback_alarm_addresses enable row level security;
alter table feedback_alarm_addresses force row level security;
create policy org_isolation on feedback_alarm_addresses
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_alarm_addresses as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_alarm_addresses as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_alarm_addresses as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table feedback_alarms (
  item_id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  tool text not null check (tool in ('alertmanager', 'grafana', 'sentry', 'datadog', 'pagerduty', 'own')),
  fingerprint text check (fingerprint ~ '^[0-9a-f]{64}$'),
  state text not null default 'firing' check (state in ('firing', 'resolved')),
  service text check (char_length(service) between 1 and 200),
  environment text check (char_length(environment) between 1 and 200),
  severity text check (char_length(severity) between 1 and 40),
  latest_text text check (char_length(latest_text) between 1 and 4000),
  link text check (char_length(link) between 1 and 1000),
  began_at timestamptz not null,
  resolved_at timestamptz,
  back_at timestamptz,
  minutes integer[] not null check (cardinality(minutes) = 60),
  minutes_to timestamptz not null,
  message_ids text[] not null default '{}' check (cardinality(message_ids) <= 200),
  follows uuid,
  closed_by_alarm boolean not null default false,
  others jsonb check (jsonb_typeof(others) = 'object' and octet_length(others::text) <= 1048576),
  merges jsonb check (jsonb_typeof(merges) = 'array' and jsonb_array_length(merges) <= 5 and octet_length(merges::text) <= 65536),
  looked_at timestamptz,
  theme_asked_at timestamptz,
  created_at timestamptz not null default now(),
  check ((fingerprint is null) = (others is not null)),
  check ((state = 'resolved') = (resolved_at is not null)),
  foreign key (org_id, item_id) references feedback_items (org_id, id) on delete cascade,
  foreign key (org_id, follows) references feedback_items (org_id, id) on delete set null (follows)
);
-- Which item an alarm belongs to, the newest first.
create index feedback_alarms_same_idx on feedback_alarms (org_id, project_id, fingerprint, created_at desc) where fingerprint is not null;
-- How many different alarms came in the last hour, and the item that holds the ones beyond.
create index feedback_alarms_newest_idx on feedback_alarms (org_id, project_id, created_at desc);
create index feedback_alarms_unseen_idx on feedback_alarms (org_id, project_id) where looked_at is null;
create index feedback_alarms_item_idx on feedback_alarms (org_id, item_id);
create index feedback_alarms_follows_idx on feedback_alarms (org_id, follows) where follows is not null;
alter table feedback_alarms enable row level security;
alter table feedback_alarms force row level security;
create policy org_isolation on feedback_alarms
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_alarms as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_alarms as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_alarms as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

alter table feedback_items drop constraint feedback_items_source_check;
alter table feedback_items add constraint feedback_items_source_check check (source in ('web_form', 'api', 'mcp', 'member', 'application', 'alarm')) not valid;
alter table feedback_items validate constraint feedback_items_source_check;
alter table feedback_items drop constraint feedback_items_submitter_check;
alter table feedback_items add constraint feedback_items_submitter_check
  check (jsonb_typeof(submitter) = 'object' and submitter->>'kind' in ('member', 'external', 'api_token', 'mcp_client', 'monitoring') and octet_length(submitter::text) <= 2048) not valid;
alter table feedback_items validate constraint feedback_items_submitter_check;
