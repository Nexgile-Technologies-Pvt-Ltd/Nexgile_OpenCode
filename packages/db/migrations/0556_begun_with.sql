-- QAL (#1865): what the requirements of a work item said when the work on it began (apps/platform-api/src/specs/work-items/begun-with.ts,
-- docs/specs/work-items.md). A requirement is agreed, somebody builds it, and then the customer wants 14 days instead of 30. The page of the
-- item showed the new sentence as if it had always stood there, and whoever had begun it, or was done with it, was told nothing.
--
-- One row for each criterion of its spec that an item names, or has with a whole requirement (`whole`). words: what it said when the item got
-- it or, later, when somebody began to work on it or said that the item still fits; null for a criterion that came to a whole requirement
-- since. changed_at: since when the document says something else, or has it no more; null while it says the same. It is worked out when the
-- text is stored, so that no list has to read a document. told: of which words whoever has the item was told, as a hash, so that the same
-- words are not told twice.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, area_limit for
-- people with a part of the project (a row is shown with its item, as a tick is since 0546), indexes starting with org_id. No person is named:
-- the history of the item says who. Expand only: a new table, empty for the items of before, which say nothing until they are begun again.

create table work_item_requirement_words (
  org_id uuid not null,
  work_item_id uuid not null,
  spec_id uuid not null,
  criterion_id text not null check (char_length(criterion_id) between 1 and 64),
  whole text check (char_length(whole) between 1 and 64),
  words text check (char_length(words) <= 4000),
  is_begun boolean not null default false,
  kept_at timestamptz not null default now(),
  changed_at timestamptz,
  told text check (char_length(told) = 64),
  primary key (org_id, work_item_id, criterion_id),
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete cascade,
  check (words is not null or (whole is not null and changed_at is not null))
);
-- Every new text of the requirements asks which items rest on it.
create index work_item_requirement_words_spec_idx on work_item_requirement_words (org_id, spec_id);
-- The home, the alert beside the requirements and the filter of the list begin with the few items that something changed for.
create index work_item_requirement_words_changed_idx on work_item_requirement_words (org_id, spec_id, work_item_id) where is_begun and changed_at is not null;
alter table work_item_requirement_words enable row level security;
alter table work_item_requirement_words force row level security;
create policy org_isolation on work_item_requirement_words
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_requirement_words as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_requirement_words as permissive for select to nexgile_backup using (true);
create policy area_limit on work_item_requirement_words as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from public.work_items w where w.org_id = work_item_requirement_words.org_id and w.id = work_item_requirement_words.work_item_id));
