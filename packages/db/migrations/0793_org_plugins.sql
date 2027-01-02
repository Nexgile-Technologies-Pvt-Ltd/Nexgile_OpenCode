-- CTL-14 (#2394): which plugins an organisation lets its work use, and the ones that it gives out (apps/platform-api/src/modules/org-plugins,
-- docs/cloud/plugin-rules.md).
--
-- org_plugin_rules: which plugins may be used at all: all of them, only those of the list, or none. stamp goes up with each change that a workspace has to
--   hear of, so that a heartbeat compares one number. No row: all.
-- org_plugin_marketplaces: a repository that lists plugins. standing null: it was read, and nobody has said yet what holds for it. left_out: entries that
--   could not be read, with the reason.
-- org_plugins: a plugin of the list, or one that is forbidden. standing null: it waits for somebody. own_standing: somebody said it for this one, and not for
--   its whole marketplace. used: the version that workspaces use. seen: what its folder looked like at the last look, so that nothing is read twice.
-- org_plugin_versions: each version that was read: its tar (an object of the class plugin_bundle), its sums, what it may do (brings) and what the scan found.
-- org_plugin_troubles: what a workspace says is wrong there with a plugin that it uses.
-- workspace_rules_held.plugins_stamp: the runner of the workspace said that it holds these rules too, as they stood at that stamp.
--
-- They count only where the operator's switch cloud.plugin_rules is on; without a row nothing changes for anybody.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: five new tables, and a column that may be null.
create table org_plugin_rules (
  org_id uuid primary key references organizations(id) on delete cascade,
  allowed text not null default 'all' check (allowed in ('all', 'list', 'none')),
  revision int not null default 1 check (revision >= 1),
  stamp bigint not null default 1 check (stamp >= 1),
  stamped_at timestamptz not null default now(),
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz
);
create index org_plugin_rules_changed_by_idx on org_plugin_rules (changed_by) where changed_by is not null;

create table org_plugin_marketplaces (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  -- The page of its repository, the branch, tag or commit and the folder in it; and its page in one way of writing, whoever wrote it how.
  address text not null check (length(address) between 1 and 600),
  ref text check (length(ref) between 1 and 300),
  path text not null default '' check (length(path) <= 500),
  place text not null check (length(place) between 1 and 600),
  name text not null check (length(name) between 1 and 200),
  standing text check (standing in ('allowed', 'forbidden')),
  left_out jsonb not null default '[]' check (jsonb_typeof(left_out) = 'array' and octet_length(left_out::text) <= 524288),
  problem jsonb check (jsonb_typeof(problem) = 'object'),
  tries int not null default 0 check (tries >= 0),
  -- When it was read to the end, and since when somebody waits for the next time.
  read_at timestamptz,
  asked_at timestamptz,
  next_at timestamptz,
  revision int not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, place)
);
create index org_plugin_marketplaces_next_idx on org_plugin_marketplaces (next_at) where next_at is not null;
create index org_plugin_marketplaces_created_by_idx on org_plugin_marketplaces (created_by) where created_by is not null;
create index org_plugin_marketplaces_updated_by_idx on org_plugin_marketplaces (updated_by) where updated_by is not null;

create table org_plugins (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  name text not null check (name ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  description text not null default '' check (length(description) <= 1000),
  standing text check (standing in ('everybody', 'recommended', 'allowed', 'forbidden')),
  own_standing boolean not null default false,
  came text not null check (came in ('file', 'repository', 'marketplace', 'nowhere')),
  file_name text check (length(file_name) between 1 and 300),
  address text check (length(address) between 1 and 600),
  ref text check (length(ref) between 1 and 300),
  path text not null default '' check (length(path) <= 500),
  marketplace_id uuid,
  used int check (used >= 1),
  newest int not null default 0 check (newest >= 0),
  -- The version of which people heard, so that a look that broke off tells of what it found, and nobody hears of it twice.
  told int not null default 0 check (told >= 0),
  seen text check (length(seen) <= 200),
  problem jsonb check (jsonb_typeof(problem) = 'object'),
  tries int not null default 0 check (tries >= 0),
  next_at timestamptz,
  revision int not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, name),
  check (used is null or used <= newest),
  check ((came = 'file') = (file_name is not null)),
  foreign key (org_id, marketplace_id) references org_plugin_marketplaces (org_id, id) on delete set null (marketplace_id)
);
create index org_plugins_marketplace_idx on org_plugins (org_id, marketplace_id) where marketplace_id is not null;
create index org_plugins_next_idx on org_plugins (next_at) where next_at is not null;
create index org_plugins_created_by_idx on org_plugins (created_by) where created_by is not null;
create index org_plugins_updated_by_idx on org_plugins (updated_by) where updated_by is not null;

create table org_plugin_versions (
  org_id uuid not null references organizations(id) on delete cascade,
  plugin_id uuid not null,
  number int not null check (number >= 1),
  version text check (length(version) between 1 and 100),
  commit_id text check (length(commit_id) <= 64),
  object_id uuid not null references objects(id) on delete cascade,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  tar_bytes bigint not null check (tar_bytes >= 0),
  bytes bigint not null check (bytes >= 0),
  files jsonb not null check (jsonb_typeof(files) = 'object'),
  -- The sums of some files by which the plugin is known again under another name.
  marks jsonb not null default '[]' check (jsonb_typeof(marks) = 'array'),
  brings jsonb not null check (jsonb_typeof(brings) = 'object'),
  scan jsonb not null check (jsonb_typeof(scan) = 'object'),
  found_by uuid references users(id) on delete set null,
  found_at timestamptz not null default now(),
  taken_by uuid references users(id) on delete set null,
  taken_at timestamptz,
  primary key (org_id, plugin_id, number),
  unique (object_id),
  foreign key (org_id, plugin_id) references org_plugins (org_id, id) on delete cascade
);
create index org_plugin_versions_found_by_idx on org_plugin_versions (found_by) where found_by is not null;
create index org_plugin_versions_taken_by_idx on org_plugin_versions (taken_by) where taken_by is not null;

create table org_plugin_troubles (
  org_id uuid not null references organizations(id) on delete cascade,
  plugin_id uuid not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  what text not null check (what in ('not_here', 'changed', 'program_missing')),
  number int not null check (number >= 1),
  words text not null default '' check (length(words) <= 300),
  at timestamptz not null default now(),
  primary key (org_id, plugin_id, workspace_id, what),
  foreign key (org_id, plugin_id) references org_plugins (org_id, id) on delete cascade
);
create index org_plugin_troubles_workspace_idx on org_plugin_troubles (workspace_id);

alter table workspace_rules_held add column plugins_stamp bigint;

do $$
declare t text;
begin
  foreach t in array array['org_plugin_rules', 'org_plugin_marketplaces', 'org_plugins', 'org_plugin_versions', 'org_plugin_troubles'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
