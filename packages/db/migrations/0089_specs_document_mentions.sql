-- DOC-4: mentions of items inside documents (apps/platform-api/src/specs/design-docs/mentions.ts).
--
-- spec_document_mentions: the work items, knowledge files, feedback items and themes a document's Markdown links to
-- through the web app's address of the item (`[NEX-41](https://<host>/o/<org>/specs/NEX/items/NEX-41)`, as `@`
-- writes it), as the document holds them now: rebuilt with its links after each new revision (SPC-09's
-- `rebuildDocumentLinks`), one row per distinct item in the order of its first link. Only items of the document's
-- own organisation (one of its slugs) and project are recorded. `target_ref` is the item's key (`NEX-41`, `FB-7`,
-- `THM-2`) or the knowledge file's id; `href` is the link as written, customer content like the text it comes from.
-- "Mentioned in" on a work item, feedback item or theme reads the rows by target. Rows go with their document.
-- Mentions of documents and headings are SPC-09's document links (spec_document_links), not rows here.
create table spec_document_mentions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  -- the item's place among the document's mentions (its first link)
  position integer not null check (position between 0 and 9999),
  target_kind text not null check (target_kind in ('work_item', 'knowledge', 'feedback', 'theme')),
  target_ref text not null check (length(target_ref) between 1 and 64),
  href text not null check (length(href) between 1 and 2048),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, document_id, position),
  unique (org_id, document_id, target_kind, target_ref),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index spec_document_mentions_target_idx on spec_document_mentions (org_id, project_id, target_kind, target_ref);
alter table spec_document_mentions enable row level security;
alter table spec_document_mentions force row level security;
create policy org_isolation on spec_document_mentions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_document_mentions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_document_mentions as permissive for select to nexgile_backup using (true);
