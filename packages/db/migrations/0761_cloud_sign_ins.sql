-- MCH-13 (#2338): short-lived sign-in to the organisation's own cloud account (apps/platform-api/src/modules/cloud-sign-ins, docs/cloud/cloud-sign-in.md).
--
-- identity_keys: the keys with which the platform signs the tokens that a customer's cloud checks. Not those of signing_keys, which runners trust: a token for
--   a cloud opens nothing here, and one of a runner nothing there. RS256, because every cloud takes it. Global, as signing_keys is.
-- identity_names: how tokens name an organisation. A customer writes this name into the rules of their cloud, so it stays when the organisation gets another
--   address (organizations.slug, which somebody else may take 30 days later), and it is never given to another organisation, also not after this one is
--   deleted: the row stays, with an id that belongs to nobody any more. So org_id has no foreign key.
-- cloud_sign_ins: what an administrator allows: tokens for one audience (empty: what the cloud usually wants). settings: the names that the cloud gave, no
--   secret. minutes: so long a token is good.
--   outside: also for work that something outside started. version goes up with each change, so that two people do not overwrite each other.
-- cloud_sign_in_places: for the work of which repositories, or under which sets of rules (CTL-6). A row goes with what it stands for.
-- cloud_sign_in_uses: for which chat or thread there was a token in the last 30 days, with its last subject. thread is empty for a command of none. No token
--   is kept.
--
-- They count only where the operator's switch cloud.identity_tokens is on; without a row nothing changes for anybody.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: five new tables.
create table identity_keys (
  kid text primary key check (kid ~ '^[A-Za-z0-9_-]{16,64}$'),
  alg text not null check (alg = 'RS256'),
  public_jwk jsonb not null,
  private_wrapped bytea not null check (length(private_wrapped) between 1 and 8192),
  iv bytea not null check (length(iv) <= 64),
  tag bytea not null check (length(tag) <= 64),
  kek_id text not null check (length(kek_id) between 1 and 256),
  created_at timestamptz not null default now(),
  active_from timestamptz not null,
  retire_after timestamptz not null,
  check (retire_after > active_from)
);
create index identity_keys_kek_id_idx on identity_keys (kek_id);
create index identity_keys_active_from_idx on identity_keys (active_from);
revoke all on identity_keys from nexgile_app;

create table identity_names (
  org_id uuid not null,
  name text not null check (length(name) between 3 and 40),
  taken_at timestamptz not null default now(),
  primary key (org_id),
  unique (name)
);

create table cloud_sign_ins (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  name text not null check (name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(name) <= 60),
  settings jsonb not null check (jsonb_typeof(settings) = 'object' and settings ? 'cloud' and octet_length(settings::text) <= 8192),
  audience text not null check (length(audience) <= 600),
  minutes int not null default 15 check (minutes between 5 and 60),
  outside boolean not null default false,
  version int not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, name)
);
create index cloud_sign_ins_created_by_idx on cloud_sign_ins (created_by) where created_by is not null;
create index cloud_sign_ins_updated_by_idx on cloud_sign_ins (updated_by) where updated_by is not null;

create table cloud_sign_in_places (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  sign_in_id uuid not null,
  repository_id uuid,
  rule_set_id uuid,
  primary key (org_id, id),
  check (num_nonnulls(repository_id, rule_set_id) = 1),
  foreign key (org_id, sign_in_id) references cloud_sign_ins (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  foreign key (org_id, rule_set_id) references org_rule_sets (org_id, id) on delete cascade
);
create unique index cloud_sign_in_places_once on cloud_sign_in_places (org_id, sign_in_id, repository_id, rule_set_id) nulls not distinct;
create index cloud_sign_in_places_repository_idx on cloud_sign_in_places (org_id, repository_id) where repository_id is not null;
create index cloud_sign_in_places_rule_set_idx on cloud_sign_in_places (org_id, rule_set_id) where rule_set_id is not null;

create table cloud_sign_in_uses (
  org_id uuid not null references organizations(id) on delete cascade,
  sign_in_id uuid not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  thread text not null check (length(thread) <= 200),
  subject text not null check (length(subject) between 1 and 127),
  first_at timestamptz not null,
  last_at timestamptz not null,
  primary key (org_id, sign_in_id, workspace_id, thread),
  foreign key (org_id, sign_in_id) references cloud_sign_ins (org_id, id) on delete cascade
);
create index cloud_sign_in_uses_workspace_idx on cloud_sign_in_uses (workspace_id);
create index cloud_sign_in_uses_last_idx on cloud_sign_in_uses (last_at);

do $$
declare t text;
begin
  foreach t in array array['identity_names', 'cloud_sign_ins', 'cloud_sign_in_places', 'cloud_sign_in_uses'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
