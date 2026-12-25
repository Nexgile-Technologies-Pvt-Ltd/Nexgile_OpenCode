-- ONT-6 (#1392): the review of the business map in Studio (apps/platform-api/src/studio/ontology, docs/agents/map-review.md). An
-- approved entry of the map is a file of the package (studio_files), and the file says what the entry is. These tables keep what a
-- package has no place for: drafts that nobody decided about yet, what a machine could not know, and who decided what.
--
-- studio_maps: one row for each project whose map somebody opened. `version`: up to which version of the project the files are taken over
-- into studio_map_entries. It catches up when the map is read, so a save knows nothing of the map. `people_for_final`: how many people
-- have to approve an action that cannot be taken back.
--
-- studio_map_entries: every entry, also those that wait outside the package (`in_package` false) and those that somebody took out (state
-- `removed`: the id stays taken, and what a machine finds there again stays out). `content` is what the entry says, as `json` and not
-- `jsonb`, because the order of the fields is the order in which a person reads them. `digest` is the digest of it that an approval is
-- bound to; null when the content has a value that no entry can have. `about` has everything beside the content: the approval, the
-- approved content that stays in use beside a changed one, the checks, the open points and the proposals of a machine (MapEntry of
-- packages/agent-ontology). `revision` counts every change of the row, so that of two people who decide at the same moment the second
-- one is told. `counts_from`: the revision at which somebody last changed what the entry says. When several people have to approve, only
-- those count who did it at this revision or a later one. The other columns are for the list.
--
-- studio_map_decisions: who decided what about which content, and when. No row is ever changed, except that `person_id` becomes null
-- when the person's account is deleted.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes
-- starting with org_id. `guest_limit` (0303, ADR 0028): a guest with a role on a project of Specs reads nothing of Studio, also not of the
-- three tables of 0357, which had no such policy yet.

create table studio_maps (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  version integer not null default 0 check (version between 0 and 5000),
  people_for_final smallint not null default 2 check (people_for_final between 1 and 3),
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
alter table studio_maps enable row level security;
alter table studio_maps force row level security;
create policy org_isolation on studio_maps
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_maps as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_maps for select to nexgile_backup using (true);

create table studio_map_entries (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  kind text not null check (kind in ('object', 'link', 'read', 'rule', 'action')),
  -- Compared byte by byte, as the paths of a package.
  entry_id text collate "C" not null check (length(entry_id) between 1 and 64),
  in_package boolean not null,
  state text not null check (state in ('draft', 'tested', 'approved', 'outdated', 'removed')),
  revision integer not null default 1 check (revision >= 1),
  content json not null check (octet_length(content::text) <= 4194304),
  digest text check (digest ~ '^sha256:[0-9a-f]{64}$'),
  about json not null,
  counts_from integer not null default 1 check (counts_from >= 1),
  title text not null check (length(title) between 1 and 400),
  owner text check (length(owner) <= 400),
  risk text not null check (risk in ('high', 'middle', 'low')),
  -- The place in the review: smaller numbers first.
  rank smallint not null check (rank >= 0),
  -- Why it is never decided together with others.
  alone text check (alone in ('action', 'money', 'guess')),
  -- Where it comes from, for the filter: 'database orders', 'document refund-policy.pdf'.
  sources text[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (org_id, project_id, kind, entry_id),
  foreign key (org_id, project_id) references studio_maps (org_id, project_id) on delete cascade
);
create index studio_map_entries_org_id_order_idx on studio_map_entries (org_id, project_id, rank, title, kind, entry_id);
alter table studio_map_entries enable row level security;
alter table studio_map_entries force row level security;
create policy org_isolation on studio_map_entries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_map_entries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_map_entries for select to nexgile_backup using (true);

create table studio_map_decisions (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  kind text not null check (kind in ('object', 'link', 'read', 'rule', 'action')),
  entry_id text collate "C" not null check (length(entry_id) between 1 and 64),
  decision text not null check (decision in ('approve', 'reject', 'change', 'give', 'take', 'turn_down', 'bring_back', 'stop')),
  -- The content that was decided about, and for a change the content after it.
  digest text check (digest ~ '^sha256:[0-9a-f]{64}$'),
  digest_after text check (digest_after ~ '^sha256:[0-9a-f]{64}$'),
  -- The revision of the entry that the person saw.
  revision integer not null check (revision >= 1),
  person_id uuid references users(id) on delete set null,
  decided_at timestamptz not null default now(),
  -- What the person wrote about it: the reason of a rejection, a note.
  note text not null default '' check (length(note) <= 1000),
  -- The version of the project that this decision made, if it changed the package.
  version integer check (version between 1 and 5000),
  foreign key (org_id, project_id) references studio_maps (org_id, project_id) on delete cascade
);
create index studio_map_decisions_org_id_entry_idx on studio_map_decisions (org_id, project_id, kind, entry_id, decided_at desc);
create index studio_map_decisions_org_id_person_idx on studio_map_decisions (org_id, project_id, person_id, decided_at) where decision = 'approve';
alter table studio_map_decisions enable row level security;
alter table studio_map_decisions force row level security;
create policy org_isolation on studio_map_decisions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_map_decisions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_map_decisions for select to nexgile_backup using (true);

do $$
declare
  name text;
begin
  foreach name in array array['studio_projects', 'studio_versions', 'studio_files', 'studio_maps', 'studio_map_entries', 'studio_map_decisions'] loop
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
  end loop;
end $$;

-- A version that only an approval made: whoever approves an entry has not written it, so STU-8 does not count them as an editor.
alter table studio_versions drop constraint studio_versions_made_by_check;
alter table studio_versions add constraint studio_versions_made_by_check check (made_by in ('person', 'assistant', 'git', 'review')) not valid;
alter table studio_versions validate constraint studio_versions_made_by_check;
