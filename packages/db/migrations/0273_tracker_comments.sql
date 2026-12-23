-- JSY-3 (#1092): comments and attached files of the copied tickets as sources (apps/platform-api/src/trackers, docs/specs/jira.md).
--
-- tracker_comments: a comment of a ticket as it was last read; `number` is its place among the comments that the connected
-- account sees. `limited`: the tracker shows it only to a group, a role or a team; it is here only when an Owner or Admin
-- wanted such comments. What a comment says is text from outside; its author is a name only.
--
-- tracker_items.comments_total: how many comments the ticket has. comments_out: the numbers of those that are not here, by
-- why (`limited`, `bot`, `status`, `secret`, `personal_data`), and `older`, how many are too old to be read. files: what the
-- tracker says of the attached files (id, name, type, size, by, at); their bytes are not here. aside_digest: over these three
-- and the comments, to see whether something changed; null while they were not read, empty when there are none.
--
-- tracker_files: the file in Knowledge that an attached file became when somebody needed it, so that it is there once.
--
-- tracker_projects.comments_read: the tickets that did not change were read with their comments too; while it is false the
-- next run reads every ticket. tracker_runs.comments: whether the run reads comments.
--
-- requirement_sources and open_point_sides get the kind `ticket`: words of a copied ticket or of a comment of it. ref_id is
-- the row of the comment or the ticket, and url the page in the tracker, which stays when the copy goes.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, keys starting with org_id. Everything goes with the ticket, the copied project or the organisation. Expand only.
alter table tracker_projects add column comments_read boolean not null default false;
alter table tracker_runs add column comments boolean not null default false;
alter table tracker_items
  add column comments_total integer not null default 0 check (comments_total >= 0),
  add column comments_out jsonb not null default '{}'::jsonb check (jsonb_typeof(comments_out) = 'object' and octet_length(comments_out::text) <= 262144),
  add column files jsonb not null default '[]'::jsonb check (jsonb_typeof(files) = 'array' and octet_length(files::text) <= 524288),
  add column aside_digest bytea;

create table tracker_comments (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid not null,
  item_id uuid not null,
  external_id bigint not null,
  number integer not null check (number >= 1),
  author text check (char_length(author) between 1 and 255),
  body text not null check (char_length(body) <= 20000),
  limited boolean not null default false,
  created_on timestamptz not null,
  changed_on timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references tracker_items (org_id, id) on delete cascade
);
create unique index tracker_comments_external on tracker_comments (org_id, item_id, external_id);
create index tracker_comments_tracker on tracker_comments (org_id, tracker_id);
alter table tracker_comments enable row level security;
alter table tracker_comments force row level security;
create policy org_isolation on tracker_comments
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on tracker_comments as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on tracker_comments as permissive for select to nexgile_backup using (true);

create table tracker_files (
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid not null,
  external_id bigint not null,
  file_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (org_id, tracker_id, external_id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index tracker_files_file on tracker_files (org_id, file_id);
alter table tracker_files enable row level security;
alter table tracker_files force row level security;
create policy org_isolation on tracker_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on tracker_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on tracker_files as permissive for select to nexgile_backup using (true);

alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'open_point', 'conclusion', 'frame', 'change', 'ticket')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;

alter table open_point_sides drop constraint open_point_sides_kind_check;
alter table open_point_sides add constraint open_point_sides_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'document', 'ticket')) not valid;
alter table open_point_sides validate constraint open_point_sides_kind_check;
