-- LIB-4 (#2079): a project of the app store goes to other organisations (apps/platform-api/src/studio/given, docs/agents/given-projects.md).
--
-- studio_giving: an owner allows that projects of the organisation go out. No row: nobody sends anything.
--
-- studio_given_projects: one project that the organisation gives, from one entry of its own store. `last_number` is the number of the version that was sent
-- last, also when it is gone. ended_at: nobody else sees it any more, because the maker took it back or Nexgile took it down (`ended_as`), with the reason
-- that those with a copy read too. A version that is approved later opens it again.
--
-- studio_given_versions: a copy of the files of one approved version of the entry, as it was sent. `waiting` for a person at Nexgile, `approved`: every
-- organisation sees it, `refused` with a reason, `ended`: it was approved, and the project was taken back. Its files are deleted then, and what was
-- decided stays. At most one of a project is open: it waits or was refused. `notes`: what the program tells the person who checks. `written_by`: as in
-- studio_store_versions. decided_by: the person at Nexgile; the organisation never sees who it was.
--
-- studio_given_reports: what somebody of any organisation reported about a version that they see. The row belongs to their organisation, and the maker does
-- not see it. No foreign key to the project: that one is a row of another organisation, and goes with it.
--
-- studio_project_origins.given_id: a project began with one of another organisation. No foreign key, for the same reason.
--
-- Four functions are the only way from one organisation to what another one gives; the policies stay as strict as everywhere.
--   studio_given_shown(): the approved versions of organisations that are there, without their files. `is_newest`: the one that everybody sees first.
--   studio_given_files(): the files of one of these versions.
--   studio_given_writers(): who of the reader's own organisation wrote in these versions, so that they do not approve a release of a project made from it.
--   studio_given_origin(): what became of the project from which one of the reader's own organisation was made.
-- studio_given_uses() counts the projects of others that were made from those of the own organisation. It names none of them.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and unit_access policies,
-- keys starting with org_id. Expand only: four new tables, a column, functions, and two checks of studio_project_origins that let the new column in.
create table studio_giving (
  org_id uuid primary key references organizations(id) on delete cascade,
  allowed_by uuid references users(id) on delete set null,
  allowed_at timestamptz not null
);

create table studio_given_projects (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  entry_id uuid,
  last_number integer not null default 0 check (last_number >= 0),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  ended_at timestamptz,
  ended_as text check (ended_as in ('maker', 'nexgile')),
  ended_by uuid references users(id) on delete set null,
  end_reason text not null default '' check (length(end_reason) <= 1000),
  primary key (org_id, id),
  foreign key (org_id, entry_id) references studio_store_entries (org_id, id) on delete set null (entry_id),
  check ((ended_at is null) = (ended_as is null)),
  check (ended_as is distinct from 'nexgile' or end_reason <> '')
);
-- A request of another organisation names it before anybody knows whose it is.
create unique index studio_given_projects_id on studio_given_projects (id);
create unique index studio_given_projects_entry on studio_given_projects (org_id, entry_id) where entry_id is not null;

create table studio_given_versions (
  org_id uuid not null,
  given_id uuid not null,
  number integer not null check (number >= 1),
  state text not null check (state in ('waiting', 'approved', 'refused', 'ended')),
  title text not null check (length(title) between 1 and 200),
  description text not null check (length(description) between 1 and 2000),
  area text not null check (length(area) between 1 and 40),
  industry text check (length(industry) between 1 and 40),
  licence text not null check (length(licence) between 1 and 40),
  note text not null default '' check (length(note) <= 2000),
  store_number integer not null check (store_number >= 1),
  -- [{path, content}], as in studio_store_versions
  files json check (octet_length(files::text) <= 67108864),
  file_count integer not null check (file_count between 1 and 2000),
  size_bytes integer not null check (size_bytes between 0 and 20971520),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  notes jsonb not null default '[]' check (jsonb_typeof(notes) = 'array'),
  sent_by uuid references users(id) on delete set null,
  sent_at timestamptz not null,
  written_by uuid[] not null default '{}',
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  reason text not null default '' check (length(reason) <= 1000),
  primary key (org_id, given_id, number),
  foreign key (org_id, given_id) references studio_given_projects (org_id, id) on delete cascade,
  check ((state = 'waiting') = (decided_at is null)),
  check (state <> 'refused' or reason <> ''),
  check ((state = 'ended') = (files is null))
);
create unique index studio_given_versions_open on studio_given_versions (org_id, given_id) where state in ('waiting', 'refused');
create index studio_given_versions_shown on studio_given_versions (given_id, number desc) where state = 'approved';
create index studio_given_versions_waiting on studio_given_versions (sent_at) where state = 'waiting';

create table studio_given_reports (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  given_id uuid not null,
  number integer not null check (number >= 1),
  -- as the person saw it: they read the answer also when the project is gone
  title text not null check (length(title) between 1 and 200),
  kind text not null check (length(kind) between 1 and 40),
  words text not null check (length(words) between 1 and 2000),
  reported_by uuid references users(id) on delete set null,
  reported_at timestamptz not null,
  answered_by uuid references users(id) on delete set null,
  answered_at timestamptz,
  answer text not null default '' check (length(answer) <= 1000),
  primary key (org_id, id),
  check ((answered_at is null) = (answer = ''))
);
create unique index studio_given_reports_id on studio_given_reports (id);
create index studio_given_reports_project on studio_given_reports (given_id, reported_at desc);
create index studio_given_reports_open on studio_given_reports (reported_at) where answered_at is null;

do $$
declare t text;
begin
  foreach t in array array['studio_giving', 'studio_given_projects', 'studio_given_versions', 'studio_given_reports'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
-- What comes from an entry of a unit is shown with it (0476).
create policy unit_access on studio_given_projects as restrictive for select to nexgile_app
  using ((select public.org_units_open()) or entry_id is null or exists (select 1 from public.studio_store_entries e where e.org_id = studio_given_projects.org_id and e.id = studio_given_projects.entry_id));
create policy unit_access on studio_given_versions as restrictive for select to nexgile_app
  using ((select public.org_units_open()) or exists (select 1 from public.studio_given_projects p where p.org_id = studio_given_versions.org_id and p.id = studio_given_versions.given_id));

alter table studio_project_origins add column given_id uuid;
alter table studio_project_origins add constraint studio_project_origins_one check (num_nonnulls(ready_id, entry_id, given_id) = 1) not valid;
alter table studio_project_origins add constraint studio_project_origins_number check ((ready_id is null) = (number is not null)) not valid;
alter table studio_project_origins validate constraint studio_project_origins_one;
alter table studio_project_origins validate constraint studio_project_origins_number;
alter table studio_project_origins drop constraint studio_project_origins_check;
alter table studio_project_origins drop constraint studio_project_origins_check1;
-- studio_project_origins_given, for given_id: 0568 builds it, because the table is there already and people write to it meanwhile.

create function studio_given_shown(p_given uuid default null) returns table (
  given_id uuid, number integer, is_newest boolean, is_ours boolean, maker text, title text, description text, area text, industry text, licence text, note text,
  summary jsonb, file_count integer, size_bytes integer, checked_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public rows 1000 as $$
  select v.given_id, v.number, v.number = max(v.number) over (partition by v.given_id), v.org_id = nullif(current_setting('app.org_id', true), '')::uuid, o.name::text,
    v.title, v.description, v.area, v.industry, v.licence, v.note, v.summary, v.file_count, v.size_bytes, v.decided_at
  from public.studio_given_versions v join public.organizations o on o.id = v.org_id
  where v.state = 'approved' and (p_given is null or v.given_id = p_given) and o.deleted_at is null and o.suspended_at is null and (select public.guest_open())
$$;

create function studio_given_files(p_given uuid, p_number integer) returns json
language sql stable security definer set search_path = pg_catalog, public as $$
  select v.files from public.studio_given_versions v join public.organizations o on o.id = v.org_id
  where v.given_id = p_given and v.number = p_number and v.state = 'approved' and o.deleted_at is null and o.suspended_at is null and (select public.guest_open())
$$;

create function studio_given_writers(p_given uuid, p_number integer, p_after integer) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select distinct m.user_id from public.studio_given_versions v cross join lateral unnest(v.written_by) as w(id)
    join public.memberships m on m.user_id = w.id and m.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  where v.given_id = p_given and v.number > p_after and v.number <= p_number and v.state = 'approved'
$$;

-- The reader's organisation has a project that was made from it, or hears nothing. No row: the maker is not there any more.
create function studio_given_origin(p_given uuid) returns table (title text, maker text, ended_at timestamptz, ended_as text, end_reason text)
language sql stable security definer set search_path = pg_catalog, public rows 1 as $$
  select v.title, o.name::text, p.ended_at, p.ended_as, p.end_reason
  from public.studio_given_projects p join public.organizations o on o.id = p.org_id and o.deleted_at is null and o.suspended_at is null
    join lateral (select x.title from public.studio_given_versions x where x.org_id = p.org_id and x.given_id = p.id and x.state in ('approved', 'ended') order by x.number desc limit 1) v on true
  where p.id = p_given
    and exists (select 1 from public.studio_project_origins mine where mine.given_id = p_given and mine.org_id = nullif(current_setting('app.org_id', true), '')::uuid)
$$;

create function studio_given_uses() returns table (given_id uuid, uses integer)
language sql stable security definer set search_path = pg_catalog, public as $$
  select p.id, count(*)::int from public.studio_given_projects p
    join public.studio_project_origins o on o.given_id = p.id and o.org_id <> p.org_id
    join public.studio_projects made on made.org_id = o.org_id and made.id = o.project_id and made.deleted_at is null
  where p.org_id = nullif(current_setting('app.org_id', true), '')::uuid group by p.id
$$;

do $$
declare f text;
begin
  foreach f in array array['studio_given_shown(uuid)', 'studio_given_files(uuid, integer)', 'studio_given_writers(uuid, integer, integer)', 'studio_given_origin(uuid)', 'studio_given_uses()'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nexgile_app', f);
  end loop;
end $$;
