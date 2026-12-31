-- CTL-7 (#2387): sources that each person signs in to with their own account (docs/cloud/personal-sign-ins.md,
-- docs/adr/0049-calls-with-a-persons-sign-in.md).
--
-- person_sources: what an administrator chose for a source, by its address, for each workspace of the organisation that has it: `own`,
--   each person their own sign-in, or `both`, a person's own where there is one and else the one for all, only to read. No row: one for
--   all, as ever. unattended: work that nobody waits for may go out with the sign-in of its owner. way: how one signs in there, as it was
--   when it was chosen: the pages of the service and what it is asked for, or where a key goes; never a secret. client_encrypted: how
--   Nexgile is known at the service, encrypted with the organisation's key. version: goes up with each change.
--
-- person_source_places: the sources that people could sign in to in each workspace, as its runner tells them each time. It says which
--   sources a person can see (those of the workspaces they are in), and where an administrator chooses.
--
-- person_source_sign_ins: who is signed in where. id: another one for each sign-in. tokens_encrypted: the person's tokens or key,
--   encrypted with the organisation's key; null when the source does not take them any more, and the person signs in again. account: its
--   name at the source, where that says it. expires_at: until when the access is good, null when the source does not say. renews: it can be
--   renewed without the person. renewing_until: one request renews it now, and another one waits for it, because many services take a
--   renewal once only. used_at: written once a minute at most.
--
-- person_source_tries: sign-ins that a person began and that did not come back yet. Of the state in the address only the SHA-256 is
--   kept. A row goes when the person comes back, and is good for 10 minutes: the daily `source_sign_ins.sweep` deletes the others.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, keys
-- starting with org_id. A person's rows go with their membership, everything of a source with its choice, and all with the organisation.
-- Expand only: four new tables that the release before this one does not know.
create table person_sources (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('mcp', 'api')),
  address text not null check (char_length(address) between 1 and 500),
  name text not null check (char_length(name) between 1 and 200),
  mode text not null check (mode in ('own', 'both')),
  unattended boolean not null default false,
  way jsonb not null check (jsonb_typeof(way) = 'object'),
  client_encrypted bytea check (octet_length(client_encrypted) <= 32768),
  version integer not null default 1 check (version > 0),
  set_by uuid references users (id) on delete set null,
  set_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, kind, address)
);
create index person_sources_set_by_idx on person_sources (set_by) where set_by is not null;

create table person_source_places (
  org_id uuid not null,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  slug text not null check (char_length(slug) between 1 and 100),
  kind text not null check (kind in ('mcp', 'api')),
  address text not null check (char_length(address) between 1 and 500),
  name text not null check (char_length(name) between 1 and 200),
  way jsonb not null check (jsonb_typeof(way) = 'object'),
  primary key (org_id, workspace_id, slug)
);
create index person_source_places_workspace_idx on person_source_places (workspace_id);
create index person_source_places_address_idx on person_source_places (org_id, kind, address);

create table person_source_sign_ins (
  org_id uuid not null,
  id uuid not null,
  source_id uuid not null,
  user_id uuid not null,
  tokens_encrypted bytea check (octet_length(tokens_encrypted) <= 131072),
  account text check (char_length(account) between 1 and 320),
  expires_at timestamptz,
  renews boolean not null,
  renewing_until timestamptz,
  signed_in_at timestamptz not null,
  ended_at timestamptz,
  used_at timestamptz,
  primary key (org_id, id),
  unique (org_id, source_id, user_id),
  check ((tokens_encrypted is null) = (ended_at is not null)),
  foreign key (org_id, source_id) references person_sources (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index person_source_sign_ins_user_idx on person_source_sign_ins (org_id, user_id);

create table person_source_tries (
  org_id uuid not null,
  id uuid not null,
  state_hash bytea not null check (octet_length(state_hash) = 32),
  source_id uuid not null,
  user_id uuid not null,
  verifier_encrypted bytea not null check (octet_length(verifier_encrypted) <= 4096),
  expires_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, state_hash),
  foreign key (org_id, source_id) references person_sources (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index person_source_tries_source_idx on person_source_tries (org_id, source_id);
create index person_source_tries_user_idx on person_source_tries (org_id, user_id);

do $$
declare
  t text;
begin
  foreach t in array array['person_sources', 'person_source_places', 'person_source_sign_ins', 'person_source_tries'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
