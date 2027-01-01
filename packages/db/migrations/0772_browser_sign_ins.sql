-- SHW-9 (#2347): sign-ins of the browser at a test environment that hold for the whole organisation (docs/cloud/browser-sign-ins.md).
--
-- browser_sign_ins: one for an environment, by its name and its address. state_encrypted: its cookies and site storage, encrypted with the
--   organisation's key; null once it ended. account: the test account that signs in again, by its name; account_encrypted: its user name,
--   password and the key of its codes, encrypted in the same way. days: for how long each one is kept, until expires_at. ended_at and end_reason:
--   it is over, and the row stays 30 days so that people see why. turn, turn_until and turn_workspace: that workspace signs in again now, and the
--   others wait. tied: the environment takes it only from where it was made. renew_fails and renew_problem: how often in a row that did not work, and why the last time. version: goes up with each change.
--
-- browser_sign_in_offers: what an administrator is about to share, from the browser of a workspace. It holds for nobody until they do, and is gone
--   after 15 minutes. accounts_encrypted: the test accounts of the environment that this workspace has values for; accounts: their names.
--
-- browser_sign_in_uses: which workspace opened an environment with it, and when, for 90 days.
--
-- browser_production_places: the addresses that the project files of the workspaces mark as production, as their runners tell them. Nothing is kept
--   for one of them, whatever another project file calls it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys
-- starting with org_id. Everything goes with the organisation; offers and production places also with their workspace.
-- Expand only: four new tables that the release before this one does not know.
create table browser_sign_ins (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  environment text not null check (char_length(environment) between 1 and 32),
  address text not null check (char_length(address) between 1 and 500),
  kind text not null check (kind in ('local', 'dev', 'staging', 'preview')),
  sites text[] not null,
  state_encrypted bytea check (octet_length(state_encrypted) <= 4194304),
  account text check (char_length(account) between 1 and 100),
  account_encrypted bytea check (octet_length(account_encrypted) <= 65536),
  days smallint not null check (days between 1 and 30),
  saved_by uuid references users (id) on delete set null,
  saved_at timestamptz not null,
  renewed_at timestamptz,
  expires_at timestamptz not null,
  ended_at timestamptz,
  ended_by uuid references users (id) on delete set null,
  end_reason text check (end_reason in ('person', 'time', 'site', 'left', 'production')),
  turn uuid,
  turn_until timestamptz,
  turn_workspace uuid references workspaces (id) on delete set null,
  renew_fails smallint not null default 0 check (renew_fails >= 0),
  renew_problem text check (renew_problem in ('no_form', 'not_let_in', 'asks_more', 'not_open')),
  renew_failed_at timestamptz,
  tied boolean not null default false,
  version integer not null default 1 check (version > 0),
  changed_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, environment, address),
  check ((ended_at is null) = (end_reason is null)),
  check (ended_at is null or (state_encrypted is null and account_encrypted is null and turn is null)),
  check ((account is null) = (account_encrypted is null) or ended_at is not null),
  check ((turn is null) = (turn_until is null))
);
create index browser_sign_ins_saved_by_idx on browser_sign_ins (saved_by) where saved_by is not null;
create index browser_sign_ins_ended_by_idx on browser_sign_ins (ended_by) where ended_by is not null;
create index browser_sign_ins_turn_workspace_idx on browser_sign_ins (turn_workspace) where turn_workspace is not null;
create index browser_sign_ins_expires_idx on browser_sign_ins (expires_at) where ended_at is null;
create index browser_sign_ins_ended_idx on browser_sign_ins (ended_at) where ended_at is not null;

create table browser_sign_in_offers (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid not null,
  environment text not null check (char_length(environment) between 1 and 32),
  address text not null check (char_length(address) between 1 and 500),
  kind text not null check (kind in ('local', 'dev', 'staging', 'preview')),
  sites text[] not null,
  state_encrypted bytea not null check (octet_length(state_encrypted) <= 4194304),
  accounts text[] not null,
  usual_account text check (char_length(usual_account) between 1 and 100),
  accounts_encrypted bytea not null check (octet_length(accounts_encrypted) <= 1048576),
  expires_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index browser_sign_in_offers_user_idx on browser_sign_in_offers (org_id, user_id);
create index browser_sign_in_offers_workspace_idx on browser_sign_in_offers (workspace_id);
create index browser_sign_in_offers_expires_idx on browser_sign_in_offers (expires_at);

create table browser_sign_in_uses (
  org_id uuid not null,
  id uuid not null,
  sign_in_id uuid not null,
  workspace_id uuid references workspaces (id) on delete cascade,
  used_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, sign_in_id) references browser_sign_ins (org_id, id) on delete cascade
);
create index browser_sign_in_uses_sign_in_idx on browser_sign_in_uses (org_id, sign_in_id, used_at desc);
create index browser_sign_in_uses_workspace_idx on browser_sign_in_uses (workspace_id);
create index browser_sign_in_uses_used_idx on browser_sign_in_uses (used_at);

create table browser_production_places (
  org_id uuid not null references organizations (id) on delete cascade,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  environment text not null check (char_length(environment) between 1 and 32),
  address text not null check (char_length(address) between 1 and 500),
  seen_at timestamptz not null,
  primary key (org_id, workspace_id, environment, address)
);
create index browser_production_places_workspace_idx on browser_production_places (workspace_id);
create index browser_production_places_address_idx on browser_production_places (org_id, address);

do $$
declare
  t text;
begin
  foreach t in array array['browser_sign_ins', 'browser_sign_in_offers', 'browser_sign_in_uses', 'browser_production_places'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
