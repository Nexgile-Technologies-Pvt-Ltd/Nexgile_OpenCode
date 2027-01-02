-- ONE-5 (#2445): in how many records two systems do not say the same of a field (apps/platform-api/src/company-map/leads/count.ts, docs/agents/who-counts.md). Behind cloud.company_map, off.
-- Numbers and names of systems and fields; never a key and never a value of a source.
--
-- company_map_key_counts has one row for each thing of the map already, which comes and goes with its entry. Here are its numbers about fields, for kind = 'thing' alone:
-- fields: for each field that several of its systems have, how many records were held beside each other and how many of them differ, and for each system in how many it has a value and was changed
--   last. With it stands what the numbers were counted for (the systems, the key and the tables), so that numbers about another thing are never shown. null: nobody has counted yet.
-- fields_at: when. fields_why: why the last try gave no number. fields_tries: how often that was so in a row. fields_next_at: when somebody looks whether it has to be counted again. null: nobody
--   has to. fields_asked_at: since when a person waits for new numbers; null: nobody does.
--
-- Expand only: columns that may be null, and one with a default.
alter table company_map_key_counts
  add column fields json,
  add column fields_at timestamptz,
  add column fields_why text check (fields_why in ('nobody', 'runtime', 'away', 'nothing', 'limit', 'no_room', 'failed')),
  add column fields_tries smallint not null default 0 check (fields_tries >= 0),
  add column fields_next_at timestamptz,
  add column fields_asked_at timestamptz;
alter table company_map_key_counts
  add constraint company_map_key_counts_fields_check check (((fields is null) = (fields_at is null)) and (kind = 'thing' or (fields is null and fields_why is null and fields_next_at is null and fields_asked_at is null)));
-- the things that are here already are counted by the clock, one after the other
update company_map_key_counts set fields_next_at = next_at where kind = 'thing';
