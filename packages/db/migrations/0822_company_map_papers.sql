-- DRF-3 (#2448): the documents of Knowledge on which the company map rests, and those that a draft of it reads (docs/cloud/company-map-drafts.md). No word of a document is here, and no name of
-- a file but the one that an entry of the map has for it: the sentences stand in the entries.
--
-- company_map_papers: every document that an entry names and that is kept in Knowledge. ref: what the entry calls it. file_id: the file. It stays here when the file is deleted for good, so that
--   nobody is shown a sentence of a file that nobody may open any more; for that reason it points to no row. read_version: the version of its text that the entries were held against last, null
--   before the first time. looked_at: when. dated: from when on it holds, or when it was changed last, as far as somebody has read it. stands: how the last look found the file, in a word (the
--   version of its text, or that it is gone); changes: how often the map had changed by then (company_maps.changes); next_at: when somebody has to look again without a change. What a look found
--   stands in company_map_watched, with "paper <file_id>" as its source.
-- company_draft_papers: the files that a run reads, in the order in which it reads them. state: what became of each (MAP_DRAFT_PAPER_STATES of the contract). used: sentences that came into the
--   map; dropped: sentences that the model gave and that do not stand in it. newer: how many newer ones say something else. dated: from when on it holds, or when it was changed last.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: new tables that the release before this one does not know. What the map has already is taken in once, here.
create table company_map_papers (
  org_id uuid not null references organizations (id) on delete cascade,
  ref text not null check (char_length(ref) between 1 and 1000),
  file_id uuid not null,
  read_version integer check (read_version > 0),
  looked_at timestamptz,
  dated date,
  stands text check (char_length(stands) between 1 and 60),
  changes bigint not null default 0 check (changes >= 0),
  next_at timestamptz,
  primary key (org_id, ref, file_id)
);
create index company_map_papers_file_idx on company_map_papers (org_id, file_id);

create table company_draft_papers (
  org_id uuid not null,
  run_id uuid not null,
  file_id uuid not null,
  place integer not null check (place >= 0),
  state text not null check (state in ('waiting', 'read', 'same', 'no_text', 'closed', 'kept', 'not_valid', 'unread', 'later')),
  dated date,
  used integer not null default 0 check (used >= 0),
  dropped integer not null default 0 check (dropped >= 0),
  newer integer not null default 0 check (newer >= 0),
  primary key (org_id, run_id, file_id),
  foreign key (org_id, run_id) references company_draft_runs (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index company_draft_papers_file_idx on company_draft_papers (org_id, file_id);

insert into company_map_papers (org_id, ref, file_id)
select distinct e.org_id, d.key, d.value::uuid from company_map_entries e cross join lateral json_each_text(case when json_typeof(e.about -> 'documents') = 'object' then e.about -> 'documents' end) d
where char_length(d.key) between 1 and 1000 and d.value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' on conflict do nothing;
insert into company_map_papers (org_id, ref, file_id)
select distinct e.org_id, d.key, d.value::uuid from company_map_texts e cross join lateral json_each_text(case when json_typeof(e.about -> 'documents') = 'object' then e.about -> 'documents' end) d
where char_length(d.key) between 1 and 1000 and d.value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' on conflict do nothing;

alter table company_map_papers enable row level security;
alter table company_map_papers force row level security;
create policy org_isolation on company_map_papers using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_papers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_papers as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_papers as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_draft_papers enable row level security;
alter table company_draft_papers force row level security;
create policy org_isolation on company_draft_papers using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_draft_papers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_draft_papers as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_draft_papers as restrictive for select to nexgile_app using ((select public.guest_open()));
