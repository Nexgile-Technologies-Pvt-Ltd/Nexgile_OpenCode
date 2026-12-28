-- WRK-3 (#1890): a test at each line of what a work item is done when, and who ticked the line
-- (apps/platform-api/src/testing/line-tests.ts, apps/platform-api/src/specs/work-items/ticks.ts, docs/specs/tests.md).
--
-- test_case_item_lines: the test cases that check a line of the item's own. A line has no id: line_key is the hash of its words
-- without spaces and case, as in test_case_criteria.criterion_key (a criterion of a requirement is linked there), and it follows the
-- line when somebody words it anew. words_key: the key of the words that the line had when a person last said that the case fits it.
-- The row goes with the link between the case and the item, so a case checks a line only of an item that it is linked to. A row
-- whose line was taken out says nothing, and is there again when the line comes back.
--
-- work_item_ticks: a person says that a line holds. criterion: the id of the requirement's criterion, or '' for a line of the
-- item's own. words_key: the words that the person ticked; a line that says something else by now is not ticked.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- area_limit for people with a part of the project (docs/adr/0027-project-areas.md), indexes starting with org_id. People become null.
-- Expand only: new tables.

create table test_case_item_lines (
  org_id uuid not null,
  case_id uuid not null,
  work_item_id uuid not null,
  line_key text not null check (char_length(line_key) between 1 and 100),
  words_key text not null check (char_length(words_key) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (org_id, case_id, work_item_id, line_key),
  foreign key (org_id, case_id, work_item_id) references test_case_work_items (org_id, case_id, work_item_id) on delete cascade
);
-- The tests of the lines of an item.
create index test_case_item_lines_item_idx on test_case_item_lines (org_id, work_item_id, line_key);
alter table test_case_item_lines enable row level security;
alter table test_case_item_lines force row level security;
create policy org_isolation on test_case_item_lines
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_case_item_lines as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_case_item_lines as permissive for select to nexgile_backup using (true);
-- both ends are shown, or neither, as for test_case_work_items
create policy area_limit on test_case_item_lines as restrictive for select to nexgile_app using ((select public.area_open())
  or (exists (select 1 from public.test_cases c where c.org_id = test_case_item_lines.org_id and c.id = test_case_item_lines.case_id) and exists (select 1 from public.work_items w where w.org_id = test_case_item_lines.org_id and w.id = test_case_item_lines.work_item_id)));

create table work_item_ticks (
  org_id uuid not null,
  work_item_id uuid not null,
  criterion text not null default '' check (char_length(criterion) <= 32),
  words_key text not null check (char_length(words_key) between 1 and 100),
  ticked_by uuid references users(id) on delete set null,
  ticked_at timestamptz not null default now(),
  primary key (org_id, work_item_id, criterion, words_key),
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete cascade
);
create index work_item_ticks_ticked_by_idx on work_item_ticks (ticked_by) where ticked_by is not null;
alter table work_item_ticks enable row level security;
alter table work_item_ticks force row level security;
create policy org_isolation on work_item_ticks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_ticks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_ticks as permissive for select to nexgile_backup using (true);
create policy area_limit on work_item_ticks as restrictive for select to nexgile_app
  using ((select public.area_open()) or work_item_id in (select public.area_items()));
