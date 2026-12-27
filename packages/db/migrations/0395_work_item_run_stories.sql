-- A cloud run may do a whole story of a spec (apps/platform-api/src/handoff/stories.ts): one thread and one pull request for all
-- of its tasks, and several stories may be handed over at once, each with its own run and budget.
--
-- work_item_run_items: the tasks a run does besides `work_item_runs.work_item_id`, which is the first of them. An item is in
-- one run that is not final at a time, whichever of the two says so; the hand-off lock of the organisation keeps that.
--
-- work_item_runs.story_id, story_title: the requirement as the spec had it when the run was asked for ("2", "A customer
-- sends something back"). waits_for: the keys of the items outside the run that its own wait for and that are not done. While
-- it holds one the run stays `queued` and has no dispatch job; it empties when the last of them is done or canceled, and
-- released_at says when that was. Null: the run never waited.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Rows go with their run and item. Expand only.

alter table work_item_runs add column story_id text check (char_length(story_id) between 1 and 100);
alter table work_item_runs add column story_title text check (char_length(story_title) between 1 and 300);
alter table work_item_runs add column waits_for text[] not null default '{}' check (cardinality(waits_for) <= 1000);
alter table work_item_runs add column released_at timestamptz;
-- the runs that a change of an item may start
create index work_item_runs_waiting_idx on work_item_runs (org_id, project_id) where status = 'queued' and waits_for <> '{}';

create table work_item_run_items (
  org_id uuid not null references organizations(id) on delete cascade,
  run_id uuid not null,
  item_id uuid not null,
  position int not null check (position between 1 and 1000),
  primary key (org_id, run_id, item_id),
  foreign key (org_id, run_id) references work_item_runs (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade
);
create index work_item_run_items_item_idx on work_item_run_items (org_id, item_id);
alter table work_item_run_items enable row level security;
alter table work_item_run_items force row level security;
create policy org_isolation on work_item_run_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_run_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_run_items as permissive for select to nexgile_backup using (true);
create policy area_limit on work_item_run_items as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.work_item_runs r where r.org_id = work_item_run_items.org_id and r.id = work_item_run_items.run_id));
