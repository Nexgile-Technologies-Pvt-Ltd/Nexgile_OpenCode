-- USE-1 (#2465): what a word with several meanings means for one person (docs/cloud/data-questions.md, "With the company map"). Asked back once in a chat, and kept for them alone.
--
-- company_map_word_choices: one word of one person. word: as it is looked up, in small letters and without accents. said: as they wrote it. means: the key of the entry of the company
--   map, or of a column of one: `number/turnover`, `object/order#net_amount`. Nothing of the entry is kept here: an entry that is gone, or that they may not see any more, is no
--   meaning, and they are asked again.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- A choice goes with the membership of its person. Expand only: a new table that the release before this one does not know.
create table company_map_word_choices (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  person_id uuid not null,
  word text not null check (char_length(word) between 1 and 300),
  said text not null check (char_length(said) between 1 and 300),
  means text not null check (char_length(means) between 3 and 400),
  chosen_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, person_id, word),
  foreign key (org_id, person_id) references memberships (org_id, user_id) on delete cascade
);
create index company_map_word_choices_user_idx on company_map_word_choices (person_id);

alter table company_map_word_choices enable row level security;
alter table company_map_word_choices force row level security;
create policy org_isolation on company_map_word_choices using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_word_choices as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_word_choices as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_word_choices as restrictive for select to nexgile_app using ((select public.guest_open()));
