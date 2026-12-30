-- BLD-7 (#2206): skills from any Git address (apps/platform-api/src/studio/skills/from, docs/agents/skills.md).
--
-- studio_skill_addresses: which addresses an organisation allows for repositories that are not connected. `none` while there is no row. `allowed`: the
-- lines of the list, such as `github.com/acme`. `number` counts the changes, so that two people do not write over each other.
--
-- studio_skill_sources: a repository from which a skill came, once for each organisation, whatever number of skills it has. `address` is its page.
-- `repository_id`: it is connected, and read with its connection; without one it is read as everybody can, from `clone_url`, with what its server can do
-- (`abilities`). `next_at`: when somebody looks there next, once a day. `looked_at`: when that worked last. `problem` with its `problem_since` and
-- `problem_to`: why there may be nothing newer, such as that the host is away or the repository has another name. `named_at`: when its page was asked
-- for its name last.
--
-- studio_skill_follows: what one skill follows there: a branch, a tag or the default branch, and a folder. `newest_commit`, `newest_sum`: what the last
-- look saw. `newer`: a newer version than the one that the library has, in numbers only (how many files and lines); nothing of its text is kept.
-- `left_sum`: a newer version that somebody does not want.
--
-- studio_text_versions: `origin` is the version that came from the repository last, itself or one before it, and `origin_sum` the sum over the listing of
-- its folder there. `upstream`: the files as they stood there, when somebody's own changes stay in a version that came from there, so that the next
-- newer one can be compared with it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and (for what belongs to a
-- skill) unit_access policies. Expand only: three new tables, and columns that may be empty. Skills that came from a connected repository before are
-- followed from now on, each at another time of the first day.
create table studio_skill_addresses (
  org_id uuid primary key references organizations (id) on delete cascade,
  rule text not null default 'none' check (rule in ('none', 'list', 'all')),
  allowed jsonb not null default '[]' check (jsonb_typeof(allowed) = 'array' and jsonb_array_length(allowed) <= 100 and octet_length(allowed::text) <= 65536),
  number integer not null default 0 check (number >= 0),
  reason text not null default '' check (char_length(reason) <= 200),
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz,
  check (rule <> 'list' or jsonb_array_length(allowed) > 0)
);
create index studio_skill_addresses_changed_by_idx on studio_skill_addresses (changed_by) where changed_by is not null;

create table studio_skill_sources (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  address text not null check (length(address) between 1 and 2048),
  name text not null check (length(name) between 1 and 1000),
  host text check (host in ('github', 'gitlab', 'bitbucket', 'azure_devops')),
  clone_url text check (length(clone_url) between 1 and 2000),
  abilities jsonb check (octet_length(abilities::text) <= 1024),
  repository_id uuid,
  next_at timestamptz not null,
  looked_at timestamptz,
  tries integer not null default 0 check (tries >= 0),
  problem text check (length(problem) between 1 and 40),
  problem_since timestamptz,
  problem_to text check (length(problem_to) between 1 and 2000),
  named_at timestamptz,
  primary key (org_id, id),
  unique (org_id, address),
  check ((problem is null) = (problem_since is null) and (problem is not null or problem_to is null)),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id)
);
create index studio_skill_sources_next on studio_skill_sources (next_at);
create index studio_skill_sources_repository on studio_skill_sources (org_id, repository_id) where repository_id is not null;

create table studio_skill_follows (
  org_id uuid not null,
  text_id uuid not null,
  source_id uuid not null,
  ref_kind text not null check (ref_kind in ('default', 'branch', 'tag', 'commit')),
  ref_name text check (length(ref_name) between 1 and 250),
  folder text not null check (length(folder) <= 500),
  newest_commit text check (newest_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  newest_sum text check (newest_sum ~ '^[0-9a-f]{64}$'),
  newer jsonb check (jsonb_typeof(newer) = 'object' and octet_length(newer::text) <= 4096),
  left_sum text check (left_sum ~ '^[0-9a-f]{64}$'),
  problem text check (length(problem) between 1 and 40),
  problem_since timestamptz,
  primary key (org_id, text_id),
  check ((problem is null) = (problem_since is null)),
  foreign key (org_id, text_id) references studio_texts (org_id, id) on delete cascade,
  foreign key (org_id, source_id) references studio_skill_sources (org_id, id) on delete cascade
);
create index studio_skill_follows_source on studio_skill_follows (org_id, source_id);

alter table studio_text_versions
  add column origin integer,
  add column origin_sum text,
  add column upstream jsonb;
alter table studio_text_versions
  add constraint studio_text_versions_origin_check check (origin >= 1 and origin <= version and origin_sum ~ '^[0-9a-f]{64}$' and (upstream is null or (jsonb_typeof(upstream) = 'array' and octet_length(upstream::text) <= 33554432))) not valid;
alter table studio_text_versions validate constraint studio_text_versions_origin_check;

do $$
declare name text;
begin
  foreach name in array array['studio_skill_addresses', 'studio_skill_sources', 'studio_skill_follows'] loop
    execute format('alter table %I enable row level security', name);
    execute format('alter table %I force row level security', name);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, name);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', name);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', name);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
  end loop;
end $$;
create policy unit_access on studio_skill_follows as restrictive for select to nexgile_app using ((select public.org_units_open()) or exists (select 1 from public.studio_texts parent where parent.org_id = studio_skill_follows.org_id and parent.id = studio_skill_follows.text_id));

-- what came from a connected repository before: the newest version from there is where it stands now
update studio_text_versions v set origin = o.version
from (
  select each.org_id, each.text_id, each.version as at, max(came.version) as version
  from studio_text_versions each join studio_text_versions came on came.org_id = each.org_id and came.text_id = each.text_id and came.version <= each.version and came.source->>'kind' = 'git'
  group by each.org_id, each.text_id, each.version
) o
where v.org_id = o.org_id and v.text_id = o.text_id and v.version = o.at;

with came as (
  select distinct on (v.org_id, v.text_id) v.org_id, v.text_id, r.id as repository_id, r.html_url, r.full_name, r.provider, left(v.source->>'folder', 500) as folder
  from studio_text_versions v join repositories r on r.org_id = v.org_id and r.full_name = v.source->>'repository' and r.removed_at is null and r.html_url is not null
  where v.source->>'kind' = 'git' order by v.org_id, v.text_id, v.version desc, r.id
), sources as (
  insert into studio_skill_sources (id, org_id, address, name, host, repository_id, next_at)
  select distinct on (org_id, html_url) gen_random_uuid(), org_id, html_url, full_name, case when provider in ('github', 'gitlab', 'bitbucket', 'azure_devops') then provider end, repository_id, now() + random() * interval '1 day'
  from came order by org_id, html_url, repository_id
  returning id, org_id, address
)
insert into studio_skill_follows (org_id, text_id, source_id, ref_kind, folder)
select came.org_id, came.text_id, sources.id, 'default', coalesce(came.folder, '') from came join sources on sources.org_id = came.org_id and sources.address = came.html_url;
