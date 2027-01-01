-- CTL-8 (#2388): secrets of one person in a workspace that several people share (apps/platform-api/src/modules/personal-secrets, docs/cloud/personal-secrets.md).
--
-- personal_secrets: the name of an environment variable and its value for one person in one organisation. value_encrypted: encrypted with the organisation's
--   key; no answer, log line, export or audit row has it. value_bytes: its length, because all of a person together have to fit into the environment of a
--   command. everywhere: for every workspace that the person works in; else for its places. ends_at: from then on no command gets it. version goes up with each
--   change, so that nothing is overwritten in silence. used_at: when a workspace asked for it last, written once a minute at most.
-- personal_secret_places: the workspaces, and the repositories whose workspaces, a secret is for. A row goes with what it stands for, and with the person's
--   place in that workspace. A secret without a place is for none: it is never taken for one that is for every workspace.
-- personal_secret_rules: what the organisation chose: whether there are any, for which names, and whose value counts when both have the name. No row: allowed,
--   every name, the person's.
--
-- They count only where the operator's switch cloud.personal_secrets is on; without a row nothing changes for anybody.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with
-- org_id. A person's rows go with their membership, and all with the organisation. Expand only: three new tables.
create table personal_secrets (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  user_id uuid not null,
  name text not null check (name ~ '^[A-Z_][A-Z0-9_]{0,127}$'),
  value_encrypted bytea not null check (octet_length(value_encrypted) between 1 and 131072),
  value_bytes int not null check (value_bytes between 1 and 65536),
  everywhere boolean not null,
  ends_at timestamptz,
  version int not null default 1 check (version >= 1),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  used_at timestamptz,
  primary key (org_id, id),
  unique (org_id, user_id, name),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index personal_secrets_name_idx on personal_secrets (org_id, name, id);

create table personal_secret_places (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  secret_id uuid not null,
  workspace_id uuid references workspaces (id) on delete cascade,
  repository_id uuid,
  primary key (org_id, id),
  check (num_nonnulls(workspace_id, repository_id) = 1),
  foreign key (org_id, secret_id) references personal_secrets (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create unique index personal_secret_places_once on personal_secret_places (org_id, secret_id, workspace_id, repository_id) nulls not distinct;
create index personal_secret_places_workspace_idx on personal_secret_places (workspace_id) where workspace_id is not null;
create index personal_secret_places_repository_idx on personal_secret_places (org_id, repository_id) where repository_id is not null;

create table personal_secret_rules (
  org_id uuid primary key references organizations (id) on delete cascade,
  allowed boolean not null,
  names jsonb not null check (jsonb_typeof(names) = 'array' and octet_length(names::text) <= 16384),
  wins text not null check (wins in ('person', 'organization')),
  version int not null default 1 check (version >= 1),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null
);
create index personal_secret_rules_updated_by_idx on personal_secret_rules (updated_by) where updated_by is not null;

do $$
declare t text;
begin
  foreach t in array array['personal_secrets', 'personal_secret_places', 'personal_secret_rules'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
