-- PGE-7 (#1886): the one-page summary of a product, a folder or a spec (apps/platform-api/src/specs/summaries, docs/specs/one-page-summary.md).
--
-- spec_summaries: which product page is a summary, of what, and what it was made from. The text is the document's own, in spec_documents.
--   of_kind, folder_id, spec_id: what it sums up; each has one at most. It goes with its document, its folder or its spec.
--   sources: [{ kind: document | item | theme | phase | release | point, id, stamp }], in the order in which the page first names them. stamp: the text (its
--     hash) or the state of the source when the page was made or last brought up to date, by which a change is seen. Never a title or a text.
--   put_off: the stamps of the changed sources when somebody pressed Not now, by id: they are not told of again until they change again.
--   right_sha256: the text that a person said is right; the page is a draft while its text is another one.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, area_limit and
-- private_area policies, indexes starting with org_id. A guest who was given the page (guest_read) is told that it is a draft. People become null. Expand only: one new table.
create table spec_summaries (
  org_id uuid not null,
  document_id uuid not null,
  project_id uuid not null,
  of_kind text not null check (of_kind in ('product', 'folder', 'spec')),
  folder_id uuid,
  spec_id uuid,
  sources jsonb not null check (jsonb_typeof(sources) = 'array'),
  put_off jsonb not null default '{}' check (jsonb_typeof(put_off) = 'object'),
  made_by uuid references users (id) on delete set null,
  made_at timestamptz not null,
  right_sha256 text check (right_sha256 ~ '^[0-9a-f]{64}$'),
  right_by uuid references users (id) on delete set null,
  right_at timestamptz,
  primary key (org_id, document_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, folder_id) references spec_folders (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  check ((of_kind = 'folder') = (folder_id is not null) and (of_kind = 'spec') = (spec_id is not null)),
  check ((right_sha256 is null) = (right_at is null))
);
-- one summary of each thing
create unique index spec_summaries_product_key on spec_summaries (org_id, project_id) where of_kind = 'product';
create unique index spec_summaries_folder_key on spec_summaries (org_id, folder_id) where folder_id is not null;
create unique index spec_summaries_spec_key on spec_summaries (org_id, spec_id) where spec_id is not null;
create index spec_summaries_project_idx on spec_summaries (org_id, project_id);
create index spec_summaries_made_by_idx on spec_summaries (made_by) where made_by is not null;
create index spec_summaries_right_by_idx on spec_summaries (right_by) where right_by is not null;

alter table spec_summaries enable row level security;
alter table spec_summaries force row level security;
create policy org_isolation on spec_summaries using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_summaries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_summaries as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_summaries as restrictive for select to nexgile_app
  using ((select public.area_open()) or not (project_id = any ((select array(select public.area_projects()))::uuid[])) or document_id in (select public.area_documents()));
create policy private_area on spec_summaries as restrictive for select to nexgile_app
  using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()));
create policy guest_read on spec_summaries for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and document_id in (select d.document_id from public.guest_documents() d));
