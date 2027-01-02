-- CMP-8 (#2440): how many keys of an entry of the company map find their partner in another source is counted again each night (apps/platform-api/src/company-map/watch/count.ts,
-- docs/cloud/company-map-changes.md). Behind cloud.company_map, off. Numbers, names of tables and of sources; never a key and never a row of a source.
--
-- company_map_key_counts: one for each thing, link to a thing and match that counts, as of the last time that somebody could count. digest: of the text that it is about; a text that says something
--   else is counted anew. pairs: for each part of a thing (or the side of a link or match that holds the key) the source and the table, the other source and its table, how many keys were looked at
--   and which share of them has a partner. null: nobody has counted yet. why: why the last try gave no number. tries: how often that was so in a row. next_at: when it is counted again.
--
-- company_map_watched.partners: the best share since the entry was right last, for each of these places, with the digest of the text. What is much below it is a change of the source.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, a key starting with org_id. Gone with its entry.
-- Expand only: a new table, and a column that may be null.
create table company_map_key_counts (
  org_id uuid not null,
  kind text not null check (kind in ('thing', 'link', 'match')),
  entry_id text collate "C" not null,
  digest text not null check (digest ~ '^sha256:[0-9a-f]{64}$'),
  pairs json,
  counted_at timestamptz,
  why text check (why in ('nobody', 'runtime', 'away', 'nothing')),
  tries smallint not null default 0 check (tries >= 0),
  next_at timestamptz not null,
  primary key (org_id, kind, entry_id),
  foreign key (org_id, kind, entry_id) references company_map_entries (org_id, kind, entry_id) on delete cascade,
  check ((pairs is null) = (counted_at is null))
);
-- for the clock, which asks for all organisations at once
create index company_map_key_counts_due_idx on company_map_key_counts (next_at);

alter table company_map_watched add column partners json;

alter table company_map_key_counts enable row level security;
alter table company_map_key_counts force row level security;
create policy org_isolation on company_map_key_counts using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_key_counts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_key_counts as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_key_counts as restrictive for select to nexgile_app using ((select public.guest_open()));
