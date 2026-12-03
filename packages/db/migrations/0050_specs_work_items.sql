-- SPC-10: work items (apps/platform-api/src/specs/work-items/). A work item is a record with a key people can say
-- aloud (`NEX-12`), an assignee, a status everyone sees, a priority, dependencies, labels, a phase, links to the pull
-- requests and cloud threads that implement it, a history and a discussion. Items made from `tasks.md` keep a
-- `task_ref` to their task line; the line carries `_Item: NEX-12_` (SPC-10 step 3).
--
-- Keys: `n` of `<project key>-<n>` comes from `spec_projects.next_item_number` (migration 0012), taken with
-- `update spec_projects set next_item_number = next_item_number + 1 … returning next_item_number - 1` in the
-- transaction that inserts the item, so parallel creates never share a number. A rolled-back create gives its number
-- back with the row (the counter is part of the same transaction); once an item is committed its number is never
-- used again, even after the item is deleted, and the project's key is locked (`key_locked`).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation policy and the platform_roles
-- policy (migration 0049), composite foreign keys `(org_id, x_id)` so a row can never name another organisation's
-- row, indexes starting with org_id. Rows go with their project and their spec (SPC-01's purge, through the cascades).
-- A person who deletes their account is set to null (OPS-07); the record stays.

-- The phases of a project (SPC-11 manages them; SPC-10 lets an item name one).
create table spec_project_phases (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (length(name) between 1 and 100),
  position integer not null default 0 check (position >= 0),
  start_date date,
  target_date date,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (target_date is null or start_date is null or target_date >= start_date),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index spec_project_phases_name_key on spec_project_phases (org_id, project_id, lower(name));
create index spec_project_phases_project_idx on spec_project_phases (org_id, project_id, position);
alter table spec_project_phases enable row level security;
alter table spec_project_phases force row level security;
create policy org_isolation on spec_project_phases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_project_phases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table work_items (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  -- The spec the item belongs to; null for a project backlog item.
  spec_id uuid,
  number integer not null check (number >= 1),
  title text not null check (length(title) between 1 and 300),
  status text not null default 'backlog' check (status in ('backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled')),
  priority text not null default 'none' check (priority in ('urgent', 'high', 'medium', 'low', 'none')),
  type text not null default 'feature' check (type in ('feature', 'bug', 'chore', 'test', 'docs')),
  -- A person removed from the organisation stays assigned (shown as a former member) until someone changes it.
  assignee_user_id uuid references users(id) on delete set null,
  parent_id uuid,
  phase_id uuid,
  start_date date,
  due_date date,
  -- The description's three sections (16 KB each; the API counts UTF-8 bytes too).
  purpose text not null default '' check (octet_length(purpose) <= 16384),
  -- Lines that are the item's own acceptance criteria (the linked ones come live from the requirements document).
  acceptance jsonb not null default '[]'::jsonb check (jsonb_typeof(acceptance) = 'array' and pg_column_size(acceptance) <= 20480),
  out_of_scope text not null default '' check (octet_length(out_of_scope) <= 16384),
  -- Criterion ids such as `1.2` or `E1` (the task's `_Requirements:_` line when the item has one).
  requirement_ids text[] not null default '{}' check (cardinality(requirement_ids) <= 100),
  blocked_reason text check (length(blocked_reason) between 1 and 2000),
  -- Who set Blocked, and through what (the item shows an agent's badge on the reason).
  blocked_by uuid references users(id) on delete set null,
  blocked_source text check (blocked_source in ('person', 'agent', 'automation', 'mcp', 'api', 'system')),
  -- The status an item had when it was canceled (restore puts it back).
  canceled_from text check (canceled_from in ('backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done')),
  -- `{ specId, documentId, taskId }` of the task line the item was made from, or null.
  task_ref jsonb check (task_ref is null or jsonb_typeof(task_ref) = 'object'),
  -- Manual ordering (SPC-11's board and table).
  order_key text check (length(order_key) <= 64),
  -- The linked task line was removed from `tasks.md` (the item page offers Cancel or Put back).
  detached_at timestamptz,
  -- Made by generation and committed before its `_Item:` line is written (SPC-10 step 4's crash safety).
  pending_link boolean not null default false,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Optimistic concurrency: a change names the version it read (409 `version_conflict` otherwise).
  version integer not null default 1 check (version >= 1),
  check (status <> 'blocked' or blocked_reason is not null),
  check (due_date is null or start_date is null or due_date >= start_date),
  check (parent_id is null or parent_id <> id),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, parent_id) references work_items (org_id, id) on delete set null (parent_id),
  foreign key (org_id, phase_id) references spec_project_phases (org_id, id) on delete set null (phase_id)
);
-- A key names one item of a project, for ever.
create unique index work_items_number_key on work_items (org_id, project_id, number);
-- The list's filters (SPC-10 step 6).
create index work_items_project_status_idx on work_items (org_id, project_id, status, number);
create index work_items_project_assignee_idx on work_items (org_id, project_id, assignee_user_id, number);
create index work_items_spec_idx on work_items (org_id, spec_id, number) where spec_id is not null;
create index work_items_parent_idx on work_items (org_id, parent_id) where parent_id is not null;
create index work_items_phase_idx on work_items (org_id, phase_id) where phase_id is not null;
-- Member removal unassigns a person's open items in a project.
create index work_items_assignee_idx on work_items (org_id, assignee_user_id) where assignee_user_id is not null;
-- Generation and its retry find the items still waiting for their `_Item:` line.
create index work_items_pending_idx on work_items (org_id, spec_id) where pending_link;
alter table work_items enable row level security;
alter table work_items force row level security;
create policy org_isolation on work_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

-- "Waits for": `item_id` waits for `waits_for_id`. Both items are of one project; cycles are refused by the service
-- (under the project's lock), self links by the table.
create table work_item_dependencies (
  org_id uuid not null,
  project_id uuid not null,
  item_id uuid not null,
  waits_for_id uuid not null,
  -- `tasks`: from the task's `_Depends:_` line (follows the document); `record`: added on the item.
  origin text not null check (origin in ('tasks', 'record')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (item_id, waits_for_id),
  check (item_id <> waits_for_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade,
  foreign key (org_id, waits_for_id) references work_items (org_id, id) on delete cascade
);
create index work_item_dependencies_item_idx on work_item_dependencies (org_id, item_id);
create index work_item_dependencies_waits_for_idx on work_item_dependencies (org_id, waits_for_id);
alter table work_item_dependencies enable row level security;
alter table work_item_dependencies force row level security;
create policy org_isolation on work_item_dependencies
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_dependencies as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

-- The labels of a project (name and colour) and which items carry them.
create table work_item_labels (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (length(name) between 1 and 50),
  colour text not null check (colour ~ '^#[0-9a-f]{6}$'),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index work_item_labels_name_key on work_item_labels (org_id, project_id, lower(name));
alter table work_item_labels enable row level security;
alter table work_item_labels force row level security;
create policy org_isolation on work_item_labels
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_labels as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table work_item_label_links (
  org_id uuid not null,
  item_id uuid not null,
  label_id uuid not null,
  primary key (item_id, label_id),
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade,
  foreign key (org_id, label_id) references work_item_labels (org_id, id) on delete cascade
);
create index work_item_label_links_label_idx on work_item_label_links (org_id, label_id);
alter table work_item_label_links enable row level security;
alter table work_item_label_links force row level security;
create policy org_isolation on work_item_label_links
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_label_links as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

-- Pull requests (`{ repo, number, url, title, state, checks, review }`; SPC-12 fills the last four) and cloud threads
-- (`{ workspaceId, threadId, url }`, HND-02) that implement an item. Unlinking keeps the row with `unlinked_at`.
create table work_item_links (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  item_id uuid not null,
  kind text not null check (kind in ('pull_request', 'thread')),
  ref jsonb not null check (jsonb_typeof(ref) = 'object' and pg_column_size(ref) <= 4096),
  origin text not null check (origin in ('manual', 'mention', 'thread', 'mcp')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unlinked_at timestamptz,
  unlinked_by uuid references users(id) on delete set null,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade
);
-- A pull request is linked to an item at most once at a time, whatever the origin (HND-02's link and SPC-12's mention
-- of the same PR are one link); a thread likewise.
create unique index work_item_links_pull_request_key on work_item_links (org_id, item_id, lower(ref->>'repo'), (ref->>'number'))
  where kind = 'pull_request' and unlinked_at is null;
create unique index work_item_links_thread_key on work_item_links (org_id, item_id, (ref->>'workspaceId'), (ref->>'threadId'))
  where kind = 'thread' and unlinked_at is null;
create index work_item_links_item_idx on work_item_links (org_id, item_id, created_at) where unlinked_at is null;
alter table work_item_links enable row level security;
alter table work_item_links force row level security;
create policy org_isolation on work_item_links
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_links as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

-- The history of an item: one row per field a change touched, with who, through what and when. Description sections
-- record the field without their text.
create table work_item_events (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  item_id uuid not null,
  actor_user_id uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'tasks_md', 'github', 'system')),
  field text not null check (field ~ '^[a-z][a-zA-Z_]{0,39}$'),
  old jsonb check (old is null or pg_column_size(old) <= 4096),
  new jsonb check (new is null or pg_column_size(new) <= 4096),
  at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade
);
create index work_item_events_item_idx on work_item_events (org_id, item_id, at, id);
alter table work_item_events enable row level security;
alter table work_item_events force row level security;
create policy org_isolation on work_item_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_events as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

-- The discussion of an item (SPC-05's limits and secret check).
create table work_item_comments (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  item_id uuid not null,
  author_user_id uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade
);
create index work_item_comments_item_idx on work_item_comments (org_id, item_id, created_at, id);
create index work_item_comments_author_idx on work_item_comments (org_id, author_user_id) where author_user_id is not null;
alter table work_item_comments enable row level security;
alter table work_item_comments force row level security;
create policy org_isolation on work_item_comments
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_comments as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
