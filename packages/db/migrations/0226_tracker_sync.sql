-- JSY-2.1 (#1090): keeping work items and Jira tickets in step (apps/platform-api/src/trackers/sync, docs/specs/jira.md).
--
-- tracker_sync: how one copied project is kept in step. `owners` says for each field which side sets it, `priorities` what
-- Jira's names of priorities mean here. The webhook: `hook_id` is in its address, `hook_secret` signs its messages
-- (encrypted with the organisation's key), `hook_external_id` is its id in Jira when Nexgile made it there, and
-- `hook_check_at` is when that one is looked after next. `hear_at`: when the queued job runs that reads what the webhook named.
-- A row stays when the sync is turned off.
--
-- tracker_links: a work item and its ticket, one to one. The pair holds while the item's link `link_id` to the ticket does.
-- `known` has the last value of each field on both sides, `seen` the digest of the ticket (tracker_items) that was applied
-- last: a ticket with another one is applied once, whatever told about it. Null: look at it again. `problems`: what could
-- not be applied, by field. `state`: `linked`, or `gone` when Jira does not show the ticket in this project any more.
--
-- tracker_people: which member an account of a Jira is. An Admin says it; nothing is guessed from names.
--
-- tracker_hints: tickets that a webhook named and that were not read again yet. Ids only: what a message says of a ticket is
-- not used.
--
-- work_item_events.source gets `tracker`, with the ticket's key as source_ref.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, keys starting with org_id. Everything goes with the copied project or the work item, a row of tracker_people
-- with its member or the organisation. Expand only: new tables, and one more word that a check allows.
create table tracker_sync (
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid not null,
  state text not null default 'off' check (state ~ '^[a-z][a-z0-9_]{0,39}$'),
  owners jsonb not null default '{}'::jsonb check (jsonb_typeof(owners) = 'object' and octet_length(owners::text) <= 4096),
  priorities jsonb not null default '[]'::jsonb check (jsonb_typeof(priorities) = 'array' and octet_length(priorities::text) <= 131072),
  hook_id uuid,
  hook_secret bytea check (octet_length(hook_secret) <= 4096),
  hook_external_id text check (char_length(hook_external_id) between 1 and 200),
  hook_made_at timestamptz,
  hook_heard_at timestamptz,
  hook_check_at timestamptz,
  hook_failures integer not null default 0 check (hook_failures >= 0),
  hook_problem text check (hook_problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  hear_at timestamptz,
  changed_at timestamptz,
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null,
  primary key (org_id, tracker_id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  check ((hook_id is null) = (hook_secret is null) and (hook_id is null) = (hook_made_at is null))
);
create unique index tracker_sync_hook on tracker_sync (hook_id) where hook_id is not null;
create index tracker_sync_hook_check on tracker_sync (hook_check_at) where hook_check_at is not null;
create index tracker_sync_updated_by on tracker_sync (updated_by) where updated_by is not null;

create table tracker_links (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid not null,
  project_id uuid not null,
  item_id uuid not null,
  link_id uuid not null,
  external_id bigint not null,
  key text not null check (char_length(key) between 1 and 255),
  state text not null default 'linked' check (state ~ '^[a-z][a-z0-9_]{0,39}$'),
  known jsonb not null default '{}'::jsonb check (jsonb_typeof(known) = 'object' and octet_length(known::text) <= 65536),
  seen bytea check (octet_length(seen) = 16),
  problems jsonb not null default '[]'::jsonb check (jsonb_typeof(problems) = 'array' and octet_length(problems::text) <= 32768),
  changed_at timestamptz,
  created_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade
);
create unique index tracker_links_item on tracker_links (org_id, item_id);
create unique index tracker_links_ticket on tracker_links (org_id, tracker_id, external_id);
create index tracker_links_project on tracker_links (org_id, project_id);

create table tracker_people (
  org_id uuid not null references organizations (id) on delete cascade,
  address text not null check (char_length(address) between 1 and 1000),
  account_id text not null check (char_length(account_id) between 1 and 255),
  name text not null check (char_length(name) between 1 and 255),
  user_id uuid not null references users (id) on delete cascade,
  confirmed_by uuid references users (id) on delete set null,
  confirmed_at timestamptz not null,
  primary key (org_id, address, account_id)
);
create index tracker_people_user on tracker_people (user_id);
create index tracker_people_confirmed_by on tracker_people (confirmed_by) where confirmed_by is not null;

create table tracker_hints (
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid not null,
  external_id bigint not null,
  heard_at timestamptz not null,
  primary key (org_id, tracker_id, external_id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade
);

do $$
declare t text;
begin
  foreach t in array array['tracker_sync', 'tracker_links', 'tracker_people', 'tracker_hints'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end $$;

-- Added not valid and then validated, so that writers wait for the catalogue change only.
alter table work_item_events drop constraint work_item_events_source_check;
alter table work_item_events add constraint work_item_events_source_check
  check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'tasks_md', 'github', 'system', 'tracker')) not valid;
alter table work_item_events validate constraint work_item_events_source_check;
