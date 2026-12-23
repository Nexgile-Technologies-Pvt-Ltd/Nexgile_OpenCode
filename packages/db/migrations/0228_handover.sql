-- SGN-9 (#1083): what somebody looked after, before and after they leave (apps/platform-api/src/handover,
-- docs/specs/handover.md).
--
-- Most things name their person in a column of their own (a work item its assignee), and this table does not repeat it.
-- handover_things has one row for a thing about which more is to be said. `kind` and `object_id` name it: no foreign
-- key, since it may be a row of any of twenty tables, or a phase of a spec; what is gone, closed or taken by somebody
-- else is left out when the rows are read. `state`:
--   left    its person left the organisation (`from_user_id`) and nobody decided who has it now
--   nobody  somebody decided that nobody has it for now: the project's home page shows it
--   asked   `asked_user_id` was asked to look after it and did not answer yet (a connection)
--   kept    `owner_user_id` looks after it: the kinds without a column of their own (a spec, a feature, a connection)
-- `detail`: what the thing itself forgets when its person leaves: the places of an approval policy that named them.
-- `changed_by`: who decided; null when it was the leaving. `from_name`: their name then, since the organisation no longer
-- reads the account of somebody who left (as notifications.actor_name); it goes with the account. No titles.
--
-- People become null when their account goes: what they left stays, as left by a deleted account. Tenant convention:
-- org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes
-- starting with org_id. Rows go with their project, and with the organisation. Expand only.
create table handover_things (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid,
  kind text not null check (kind ~ '^[a-z][a-z_]{0,40}$'),
  object_id text not null check (char_length(object_id) between 1 and 200),
  state text not null check (state in ('left', 'nobody', 'asked', 'kept')),
  from_user_id uuid references users(id) on delete set null,
  from_name text check (char_length(from_name) <= 200),
  asked_user_id uuid references users(id) on delete set null,
  owner_user_id uuid references users(id) on delete set null,
  changed_by uuid references users(id) on delete set null,
  detail jsonb check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 8192),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, kind, object_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index handover_things_project_idx on handover_things (org_id, project_id, state);
create index handover_things_from_idx on handover_things (from_user_id) where from_user_id is not null;
create index handover_things_asked_idx on handover_things (asked_user_id) where asked_user_id is not null;
create index handover_things_owner_idx on handover_things (owner_user_id) where owner_user_id is not null;
create index handover_things_changed_by_idx on handover_things (changed_by) where changed_by is not null;
alter table handover_things enable row level security;
alter table handover_things force row level security;
create policy org_isolation on handover_things
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on handover_things as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on handover_things as permissive for select to nexgile_backup using (true);
