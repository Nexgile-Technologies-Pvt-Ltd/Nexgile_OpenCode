-- WI-3 (#749): a work item's Context. An item links to items of its own project that explain it: a document (a spec's
-- requirements, design, tasks or bugfix document, or a product, steering or system design document), optionally one
-- heading of it; a feedback item; or a feedback theme. Knowledge files keep their own table (`knowledge_links`,
-- SAG-02), which the Context shows with these.
--
-- One nullable column per target, each with a composite foreign key, so a link goes with what it points at (a purged
-- document, a deleted item or theme) and never points at a row of another organisation; `target_id` is whichever is
-- set, for the views' "linked to" filter. `heading` is the slug of a heading of the document (`agentChatHeadingSlug`,
-- the address `#<slug>` the document page scrolls to) and `heading_text` its text when it was linked, shown when the
-- document no longer has it. A target is linked once per heading (the whole document is the null heading). The route
-- checks the target's project and the count (50 a work item, knowledge files included) under the item's row lock.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: a new table nothing before this release reads.
create table work_item_context_links (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  item_id uuid not null,
  kind text not null check (kind in ('document', 'feedback_item', 'theme')),
  document_id uuid,
  feedback_item_id uuid,
  theme_id uuid,
  target_id uuid not null generated always as (coalesce(document_id, feedback_item_id, theme_id)) stored,
  heading text check (heading is null or (kind = 'document' and length(heading) between 1 and 100 and heading ~ '^[^[:space:]-]+(-[^[:space:]-]+)*$')),
  heading_text text check (heading_text is null or length(heading_text) between 1 and 200),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(document_id, feedback_item_id, theme_id) = 1),
  check (case kind when 'document' then document_id is not null when 'feedback_item' then feedback_item_id is not null else theme_id is not null end),
  check ((heading is null) = (heading_text is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, feedback_item_id) references feedback_items (org_id, id) on delete cascade,
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete cascade
);
-- One link per target and heading on an item.
create unique index work_item_context_links_target_key on work_item_context_links (org_id, item_id, target_id, coalesce(heading, ''));
-- An item's Context, oldest first.
create index work_item_context_links_item_idx on work_item_context_links (org_id, item_id, created_at);
-- The views' "linked to <item>" filter, and the purge of a target's links.
create index work_item_context_links_target_idx on work_item_context_links (org_id, target_id);
alter table work_item_context_links enable row level security;
alter table work_item_context_links force row level security;
create policy org_isolation on work_item_context_links
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_context_links as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_context_links as permissive for select to nexgile_backup using (true);
