-- SCN-4 (#2359): which packages in which versions the repositories of an organisation use, and what is known to be weak of them
-- (apps/platform-api/src/security/packages, docs/cloud/are-we-affected.md).
--
-- security_package_places: a place whose lock files are read: the default branch of a repository (kind main), or a version of it that a person marked
-- (ref_type, ref_name: a tag, a branch or a commit). commit_sha: what was read; null while it was not read yet. next_read_at: when it is looked at again;
-- asked_at: a job waits that will read it. reading_until: a copy of the platform reads it until then. problem: why it could not be read. advisories_at: the newest change of the known weaknesses that
-- it was compared with. is_cut: not every file could be listed or read.
-- listing: the files that tell packages or owners, each with its blob, so that a host that lists slowly is asked only for what changed; reader: the version of
-- the program that read them.
-- security_package_files: a file that tells packages there. signature: of its text and those beside it; the same one is not read again. problem: why it says
-- nothing. is_whole: everything that is installed stands in it. owners: who looks after it, as the CODEOWNERS file of the repository says. needs: for each of
-- its packages, in their order, the places of those that it needs.
-- security_packages: a package of such a file. short_key: the name of a Maven package without its group, which is what people type. version is empty for one that is only asked for (asks: how). through: the packages of the project that brought
-- it; null when the file does not say. since_at: when it came, or, with is_since_least, a moment at which it was there already.
-- security_package_notices: a weakness that became known and hits a repository; told_at: when the organisation was told.
--
-- advisories, advisory_ranges, advisory_reads: what the open database of weaknesses (https://osv.dev) says about packages of anybody, the same for every
-- organisation, and when each of its files was read. No row of them names an organisation, a person or a repository.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and
-- indexes starting with org_id. Expand only: new tables.
create table security_package_places (
  org_id uuid not null,
  id uuid not null,
  repository_id uuid not null,
  kind text not null check (kind in ('main', 'marked')),
  ref_type text not null check (ref_type in ('branch', 'tag', 'commit')),
  ref_name text not null check (char_length(ref_name) between 1 and 255),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{7,64}$'),
  read_at timestamptz,
  first_read_at timestamptz,
  next_read_at timestamptz not null,
  reading_until timestamptz,
  asked_at timestamptz,
  problem text check (problem in ('no_access', 'not_found', 'host_away', 'empty')),
  problem_at timestamptz,
  is_cut boolean not null default false,
  listing jsonb check (jsonb_typeof(listing) = 'array'),
  reader smallint not null default 0,
  advisories_at timestamptz,
  marked_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  primary key (org_id, id),
  check ((problem is null) = (problem_at is null)),
  check ((commit_sha is null) = (read_at is null)),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create unique index security_package_places_main on security_package_places (org_id, repository_id) where kind = 'main';
create unique index security_package_places_marked on security_package_places (org_id, repository_id, ref_type, ref_name) where kind = 'marked';
create index security_package_places_due on security_package_places (next_read_at);
create index security_package_places_marked_by on security_package_places (marked_by) where marked_by is not null;
alter table security_package_places enable row level security;
alter table security_package_places force row level security;
create policy org_isolation on security_package_places
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_package_places as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_package_places as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_package_places as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_package_files (
  org_id uuid not null,
  id uuid not null,
  place_id uuid not null,
  path text not null check (char_length(path) between 1 and 1024),
  ecosystem text not null check (char_length(ecosystem) between 1 and 40),
  signature text not null check (char_length(signature) between 1 and 100),
  problem text check (problem in ('too_large', 'conflict', 'binary', 'not_readable', 'too_many')),
  is_whole boolean not null,
  packages integer not null check (packages >= 0),
  owners text[] not null default '{}' check (cardinality(owners) <= 50),
  needs jsonb check (jsonb_typeof(needs) = 'array'),
  read_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, place_id) references security_package_places (org_id, id) on delete cascade
);
create unique index security_package_files_path on security_package_files (org_id, place_id, path);
alter table security_package_files enable row level security;
alter table security_package_files force row level security;
create policy org_isolation on security_package_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_package_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_package_files as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_package_files as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_packages (
  org_id uuid not null,
  file_id uuid not null,
  ecosystem text not null check (char_length(ecosystem) between 1 and 40),
  name_key text not null check (char_length(name_key) between 1 and 300),
  short_key text generated always as (case when ecosystem = 'Maven' then nullif(split_part(name_key, ':', 2), '') end) stored,
  name text not null check (char_length(name) between 1 and 300),
  version text not null check (char_length(version) <= 200),
  asks text check (char_length(asks) <= 200),
  is_direct boolean,
  is_dev boolean not null,
  through text[] check (cardinality(through) <= 10),
  git_commit text check (git_commit ~ '^[0-9a-f]{40,64}$'),
  is_git boolean not null default false,
  since_at timestamptz not null,
  is_since_least boolean not null,
  primary key (org_id, file_id, name_key, name, version),
  check ((version = '') = (asks is not null)),
  foreign key (org_id, file_id) references security_package_files (org_id, id) on delete cascade
);
create index security_packages_name on security_packages (org_id, name_key, ecosystem);
create index security_packages_short_name on security_packages (org_id, short_key) where short_key is not null;
alter table security_packages enable row level security;
alter table security_packages force row level security;
create policy org_isolation on security_packages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_packages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_packages as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_packages as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_package_notices (
  org_id uuid not null,
  advisory_id text not null check (char_length(advisory_id) between 1 and 100),
  severity text not null check (severity in ('critical', 'high', 'medium', 'low')),
  found_at timestamptz not null,
  told_at timestamptz,
  primary key (org_id, advisory_id)
);
create index security_package_notices_untold on security_package_notices (org_id, found_at) where told_at is null;
alter table security_package_notices enable row level security;
alter table security_package_notices force row level security;
create policy org_isolation on security_package_notices
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_package_notices as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_package_notices as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_package_notices as restrictive for select to nexgile_app using ((select public.guest_open()));

-- No tenant: what anybody can read at https://osv.dev. nexgile_app reads, the job that reads the files writes as nexgile_system.
create table advisories (
  ecosystem text not null check (char_length(ecosystem) between 1 and 40),
  id text not null check (char_length(id) between 1 and 100),
  crc bigint not null,
  is_withdrawn boolean not null,
  aliases text[] not null default '{}' check (cardinality(aliases) <= 50),
  severity text check (severity in ('critical', 'high', 'medium', 'low')),
  is_malicious boolean not null,
  summary text not null check (char_length(summary) <= 300),
  published_at timestamptz,
  modified_at timestamptz,
  new_at timestamptz not null,
  primary key (ecosystem, id)
);
create index advisories_id on advisories (id);
create index advisories_aliases on advisories using gin (aliases);
create index advisories_new on advisories (new_at);

create table advisory_ranges (
  ecosystem text not null,
  name_key text not null check (char_length(name_key) between 1 and 300),
  advisory_id text not null,
  name text not null check (char_length(name) between 1 and 300),
  weak jsonb not null check (jsonb_typeof(weak) = 'object'),
  primary key (ecosystem, name_key, advisory_id, name),
  foreign key (ecosystem, advisory_id) references advisories (ecosystem, id) on delete cascade
);
create index advisory_ranges_advisory on advisory_ranges (ecosystem, advisory_id);

create table advisory_reads (
  ecosystem text primary key check (char_length(ecosystem) between 1 and 40),
  etag text check (char_length(etag) <= 300),
  entries integer not null default 0 check (entries >= 0),
  first_read_at timestamptz,
  read_at timestamptz,
  changed_at timestamptz,
  next_read_at timestamptz not null,
  reading_until timestamptz,
  problem text check (problem in ('away', 'broken', 'smaller')),
  problem_at timestamptz,
  check ((problem is null) = (problem_at is null))
);
revoke insert, update, delete, truncate on advisories, advisory_ranges, advisory_reads from nexgile_app;
