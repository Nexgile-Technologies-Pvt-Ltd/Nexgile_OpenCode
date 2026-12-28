-- KNW-5 (#1944): clickable designs and slides as pages (apps/platform-api/src/specs/drawings, docs/specs/clickable-designs.md).
--
-- spec_drawings: a drawing of a project, one HTML page in versions. kind: `clickable`, a design that can be pressed through, or
--   `slides`. document_id: the document it draws, and requirement the id of the requirement in it (null: the whole document). Who reads
--   that document sees the drawing, and nobody else does; without a document it is for everybody who sees the project. It goes with both.
--
-- spec_drawing_versions: its versions, the highest number first on the page. html: the page as it was written; it is data and is only
--   ever drawn in the frame of the frames origin. marks: the ids of the criteria its parts carry. reaches: the outside hosts that the page
--   names, which the frame does not load. is_by_agent with kept_at null: the agent's draft, which only the person who asked for it
--   (made_by) sees until they keep it. The sweep deletes a draft that nobody kept after 7 days.
--
-- spec_drawing_comments: what people say about a place in the drawing. place: where it was pressed, as shares of the page, the part's
--   words and its criterion (null: about all of it).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, area_limit and
-- private_area policies, indexes starting with org_id. A guest who was given a document (guest_read) sees its drawings as they are kept,
-- and not what members say about them. People become null. Expand only: three new tables.
create table spec_drawings (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  kind text not null check (kind in ('clickable', 'slides')),
  title text not null check (char_length(title) between 1 and 200),
  document_id uuid,
  requirement text check (char_length(requirement) between 1 and 40),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  check (requirement is null or document_id is not null)
);
create index spec_drawings_project_idx on spec_drawings (org_id, project_id, updated_at desc);
create index spec_drawings_document_idx on spec_drawings (org_id, document_id) where document_id is not null;
create index spec_drawings_created_by_idx on spec_drawings (created_by) where created_by is not null;

create table spec_drawing_versions (
  org_id uuid not null,
  drawing_id uuid not null,
  number integer not null check (number >= 1),
  html text not null check (octet_length(html) between 1 and 2097152),
  is_by_agent boolean not null,
  note text not null default '' check (char_length(note) <= 500),
  marks jsonb not null default '[]' check (jsonb_typeof(marks) = 'array'),
  reaches jsonb not null default '[]' check (jsonb_typeof(reaches) = 'array'),
  slides smallint check (slides between 1 and 20),
  made_by uuid references users (id) on delete set null,
  made_at timestamptz not null,
  kept_by uuid references users (id) on delete set null,
  kept_at timestamptz,
  primary key (org_id, drawing_id, number),
  foreign key (org_id, drawing_id) references spec_drawings (org_id, id) on delete cascade,
  check (is_by_agent or kept_at is not null)
);
create index spec_drawing_versions_made_by_idx on spec_drawing_versions (made_by) where made_by is not null;
create index spec_drawing_versions_kept_by_idx on spec_drawing_versions (kept_by) where kept_by is not null;
-- The sweep: drafts that nobody kept.
create index spec_drawing_versions_unkept_idx on spec_drawing_versions (made_at) where kept_at is null;

create table spec_drawing_comments (
  id uuid primary key,
  org_id uuid not null,
  drawing_id uuid not null,
  version integer not null check (version >= 1),
  body text not null check (char_length(body) between 1 and 4000),
  place jsonb check (jsonb_typeof(place) = 'object'),
  author_id uuid references users (id) on delete set null,
  created_at timestamptz not null,
  done_by uuid references users (id) on delete set null,
  done_at timestamptz,
  foreign key (org_id, drawing_id) references spec_drawings (org_id, id) on delete cascade
);
create index spec_drawing_comments_drawing_idx on spec_drawing_comments (org_id, drawing_id, created_at);
create index spec_drawing_comments_author_idx on spec_drawing_comments (author_id) where author_id is not null;
create index spec_drawing_comments_done_by_idx on spec_drawing_comments (done_by) where done_by is not null;

alter table spec_drawings enable row level security;
alter table spec_drawings force row level security;
create policy org_isolation on spec_drawings using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_drawings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_drawings as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_drawings as restrictive for select to nexgile_app
  using ((select public.area_open()) or not (project_id = any ((select array(select public.area_projects()))::uuid[])) or document_id in (select public.area_documents()));
create policy private_area on spec_drawings as restrictive for select to nexgile_app
  using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()));
create policy guest_read on spec_drawings for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and document_id in (select d.document_id from public.guest_documents() d));

-- a version and a comment are shown with their drawing, or not at all
alter table spec_drawing_versions enable row level security;
alter table spec_drawing_versions force row level security;
create policy org_isolation on spec_drawing_versions using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_drawing_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_drawing_versions as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_drawing_versions as restrictive for select to nexgile_app
  using (((select public.area_open()) and (select public.private_areas_open())) or exists (select 1 from public.spec_drawings d where d.org_id = spec_drawing_versions.org_id and d.id = spec_drawing_versions.drawing_id));
create policy guest_read on spec_drawing_versions for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and kept_at is not null and drawing_id in (select d.id from public.spec_drawings d));

alter table spec_drawing_comments enable row level security;
alter table spec_drawing_comments force row level security;
create policy org_isolation on spec_drawing_comments using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_drawing_comments as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_drawing_comments as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_drawing_comments as restrictive for select to nexgile_app
  using (((select public.area_open()) and (select public.private_areas_open())) or exists (select 1 from public.spec_drawings d where d.org_id = spec_drawing_comments.org_id and d.id = spec_drawing_comments.drawing_id));
