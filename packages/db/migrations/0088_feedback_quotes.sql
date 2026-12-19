-- FB-1 (#777): quotes. Someone who may triage selects the words that matter in a feedback item's text and quotes them
-- in a theme; a theme's page lists its quotes with links back to their items, and the themes list sorts by how many
-- quotes back each theme. An item may have quotes in several themes, besides the one theme it belongs to as a whole.
--
-- feedback_quotes: the exact text (1 to 1,000 characters) and where it is in the item's body: start_offset and
-- end_offset in UTF-16 code units, as JavaScript and the browser's selection count them (the handler checks that the
-- body between them is the text; an item's body never changes, so they stay right). One quote per theme, item and
-- place (the same selection quoted twice in a theme is one quote).
--
-- People: created_by becomes null when the person is deleted (OPS-07). Tenant convention: org_id, row-level security
-- enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes starting with org_id. A quote
-- goes with its item, its theme, its project and its organisation.

create table feedback_quotes (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  theme_id uuid not null,
  item_id uuid not null,
  text text not null check (char_length(text) between 1 and 1000),
  start_offset integer not null check (start_offset >= 0),
  end_offset integer not null check (end_offset > start_offset and end_offset <= 20000),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, theme_id, item_id, start_offset, end_offset),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references feedback_items (org_id, id) on delete cascade
);
-- A theme's quotes, newest first, and the counts of the themes list.
create index feedback_quotes_theme_idx on feedback_quotes (org_id, theme_id, created_at desc);
-- An item's quotes.
create index feedback_quotes_item_idx on feedback_quotes (org_id, item_id);
alter table feedback_quotes enable row level security;
alter table feedback_quotes force row level security;
create policy org_isolation on feedback_quotes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_quotes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_quotes as permissive for select to nexgile_backup using (true);
