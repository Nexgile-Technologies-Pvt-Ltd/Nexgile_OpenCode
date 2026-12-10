-- SAG-03: the organisation Skills Library (apps/platform-api/src/skills-library). Skills people publish from the
-- desktop app or a cloud workspace, reviewed by Admins, versioned and scanned, and loaded by desktop apps and cloud
-- runners as organisation skills.
--
-- library_skills: one row per skill name in an organisation (the skill's folder name, as its SKILL.md names it).
-- state `deprecated` takes it out of what desktop apps and runners load; its versions stay for the audit trail.
-- for_everyone: loaded by every desktop app and cloud workspace of the organisation, installed or not.
-- last_version: the highest version number given out, so a number is never given twice (a rejected version is deleted
-- after 30 days, and a desktop app or runner may still know its number).
--
-- library_skill_versions: each publish is a new version (1, 2, …). Its bytes are a PLT-17 object of class
-- `skill_bundle` (owner_ref `library_skill:<skillId>:<version>`): the canonical tar of the skill folder, sha256 of that
-- tar. scan is the security scan's report (counts, findings by rule, file and line; never a secret's value).
-- review: pending until an Admin approves or rejects it (approved at once when the organisation does not require
-- review). published_from: { kind: cloud_workspace | desktop, workspaceId?, project? (a folder's base name), source }.
-- The daily `skills.retention` job deletes rejected versions 30 days after the rejection (the object, then the row).
--
-- library_skill_installs: a skill installed in one cloud workspace (workspace_id) or for one person's desktop apps
-- (user_id), never both.
--
-- library_settings: one row per organisation that changed a setting; no row means the defaults (review required,
-- scan level block-high). `off` is not a library scan level.
--
-- People: created_by, reviewed_by, published_by, installed_by and updated_by become null when the person is deleted
-- (OPS-07 keeps the skills with the organisation and shows "Deleted user"); a person's own installs go with them.
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation and platform_roles policies,
-- indexes starting with org_id. Everything goes with the organisation (PLT-17's deleteForOrg removes the objects).

create table library_skills (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (name ~ '^[a-z0-9-]{1,64}$'),
  description text check (length(description) <= 1024),
  state text not null default 'active' check (state in ('active', 'deprecated')),
  for_everyone boolean not null default false,
  last_version integer not null default 0 check (last_version >= 0),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, name)
);
alter table library_skills enable row level security;
alter table library_skills force row level security;
create policy org_isolation on library_skills
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on library_skills as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table library_skill_versions (
  org_id uuid not null references organizations(id) on delete cascade,
  skill_id uuid not null,
  version integer not null check (version >= 1),
  -- The PLT-17 object of class `skill_bundle` that holds this version's tar.
  object_id uuid not null references objects(id) on delete cascade,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes integer not null check (size_bytes >= 0),
  file_count integer not null check (file_count between 1 and 200),
  scan jsonb not null check (jsonb_typeof(scan) = 'object'),
  review text not null check (review in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  published_by uuid references users(id) on delete set null,
  published_from jsonb not null check (jsonb_typeof(published_from) = 'object'),
  published_at timestamptz not null default now(),
  primary key (skill_id, version),
  unique (object_id),
  foreign key (org_id, skill_id) references library_skills (org_id, id) on delete cascade
);
create index library_skill_versions_org_id_skill_idx on library_skill_versions (org_id, skill_id);
-- The daily retention job: rejected versions by the time of the rejection, across organisations.
create index library_skill_versions_rejected_idx on library_skill_versions (reviewed_at) where review = 'rejected';
alter table library_skill_versions enable row level security;
alter table library_skill_versions force row level security;
create policy org_isolation on library_skill_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on library_skill_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table library_skill_installs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  skill_id uuid not null,
  -- Installed in one cloud workspace,
  workspace_id uuid references workspaces(id) on delete cascade,
  -- or for one person's desktop apps.
  user_id uuid references users(id) on delete cascade,
  installed_by uuid references users(id) on delete set null,
  installed_at timestamptz not null default now(),
  check ((workspace_id is null) <> (user_id is null)),
  unique nulls not distinct (skill_id, workspace_id, user_id),
  foreign key (org_id, skill_id) references library_skills (org_id, id) on delete cascade
);
create index library_skill_installs_org_id_workspace_idx on library_skill_installs (org_id, workspace_id);
create index library_skill_installs_org_id_user_idx on library_skill_installs (org_id, user_id);
alter table library_skill_installs enable row level security;
alter table library_skill_installs force row level security;
create policy org_isolation on library_skill_installs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on library_skill_installs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table library_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  -- "Admins approve new skills and versions"
  review_required boolean not null default true,
  scan_level text not null default 'block-high' check (scan_level in ('block-high', 'warn')),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table library_settings enable row level security;
alter table library_settings force row level security;
create policy org_isolation on library_settings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on library_settings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
