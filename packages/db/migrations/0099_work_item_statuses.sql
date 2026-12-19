-- WI-4 (#750): a project's own work item statuses. Each status belongs to one of the seven fixed categories (the
-- statuses work items had before: backlog, ready, blocked, in_progress, in_review, done, canceled), so every rule
-- written against them keeps reading `work_items.status`: the tasks.md mapping, the rules of agents and MCP clients,
-- pull request sync, Done only after a merge. A project that never customised its statuses has no rows here and its
-- items no `status_id`: it behaves exactly as before.
--
-- spec_work_item_statuses: at most 20 a project (the route checks it), at least one per category, names unique in the
-- project ignoring case, `position` the order within the project's list (the board and the table show them by
-- category, then position). One default for new items, in category backlog or ready.
--
-- work_items.status_id: the item's status. `status` stays its category and is what every rule reads. The trigger
-- keeps the two together whatever writes the row: a status id of another category, of another project or none is
-- replaced by the first status (lowest position) of the item's category, and by null when the project has none. So
-- a program that sets a category (an agent setting `in_review`) puts the item in that category's first status, and
-- a status deleted from the list (its items' `status_id` set to null by the foreign key) moves them to the first
-- status left in the same category. `canceled_from_status_id` is the status a canceled item had, for restore.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: a release before this one writes `status` alone, and the
-- trigger fills `status_id` for it.
create table spec_work_item_statuses (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  category text not null check (category in ('backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled')),
  name text not null check (length(name) between 1 and 40),
  position integer not null check (position between 0 and 99),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not is_default or category in ('backlog', 'ready')),
  unique (org_id, id),
  unique (org_id, project_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- Names are unique in a project, ignoring case.
create unique index spec_work_item_statuses_name_key on spec_work_item_statuses (org_id, project_id, lower(name));
-- One default a project.
create unique index spec_work_item_statuses_default_key on spec_work_item_statuses (org_id, project_id) where is_default;
-- The first status of a category (the trigger), and the project's list in order.
create index spec_work_item_statuses_category_idx on spec_work_item_statuses (org_id, project_id, category, position, id);
alter table spec_work_item_statuses enable row level security;
alter table spec_work_item_statuses force row level security;
create policy org_isolation on spec_work_item_statuses
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_work_item_statuses as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_work_item_statuses as permissive for select to nexgile_backup using (true);

alter table work_items
  add column status_id uuid,
  add column canceled_from_status_id uuid,
  add foreign key (org_id, project_id, status_id) references spec_work_item_statuses (org_id, project_id, id) on delete set null (status_id),
  add foreign key (org_id, project_id, canceled_from_status_id) references spec_work_item_statuses (org_id, project_id, id) on delete set null (canceled_from_status_id);
-- The views' status filter and group, and the foreign keys' deletes.
create index work_items_status_id_idx on work_items (org_id, status_id) where status_id is not null;
create index work_items_canceled_from_status_id_idx on work_items (org_id, canceled_from_status_id) where canceled_from_status_id is not null;

create function work_items_status_id() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if new.status_id is not null and exists (
    select 1 from public.spec_work_item_statuses s
    where s.org_id = new.org_id and s.project_id = new.project_id and s.id = new.status_id and s.category = new.status
  ) then
    return new;
  end if;
  new.status_id := (
    select s.id from public.spec_work_item_statuses s
    where s.org_id = new.org_id and s.project_id = new.project_id and s.category = new.status
    order by s.position, s.id limit 1
  );
  return new;
end
$$;
revoke all on function work_items_status_id() from public;

create trigger work_items_status_id before insert or update of status, status_id on work_items
  for each row execute function work_items_status_id();
