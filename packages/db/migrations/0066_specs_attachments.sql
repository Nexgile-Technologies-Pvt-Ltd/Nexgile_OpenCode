-- SPC-17: images and files attached to spec documents, comments and work items (apps/platform-api/src/specs/attachments.ts).
--
-- One row per attachment. The bytes are a PLT-17 object of the class `spec_attachment` (`object_id`), stored under a
-- key made of ids only; `name` is the person's file name (1 to 200 characters, no control character), shown as text
-- and never part of a key or a path (exports use `safeAssetName(name)`). `target_type` and `target_id` name what the
-- attachment belongs to; `document_id` is the document of a document or a comment target, so reads and the retention
-- check need no join through comments.
--
-- `status`: `uploading` from the create route until the inspection job has read the bytes; `ready` once their type,
-- image size and (for text) the secret check passed; `refused` with `refuse_reason` (`type_not_allowed`,
-- `secret_in_attachment`, `image_too_large`, or `upload_rejected` when PLT-17's own check refused the object), and its
-- object deleted. `refuse_rule` is the rule a secret finding matched (never the value). `width` and `height` come from
-- an image's header only.
--
-- `deleted_at`: deleted by a person. A document image stays readable while a version of its document or the current
-- text uses its URL; the daily `specs.attachments.sweep` deletes the object and the row 30 days after `deleted_at` when
-- nothing uses it, `uploading` rows after 24 hours and `refused` rows after a day. Rows go with their project and
-- document (the cascades); comment and work item rows follow their comment or item through the sweep. A person who
-- deletes their account is set to null (OPS-07); the attachment stays with the organisation.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation and platform_roles policies,
-- composite foreign keys `(org_id, x_id)`, indexes starting with org_id (the sweep's indexes are read by the system role
-- across organisations).

create table spec_attachments (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  target_type text not null check (target_type in ('document', 'comment', 'work_item')),
  target_id uuid not null,
  document_id uuid,
  name text not null check (length(name) between 1 and 200 and name !~ '[[:cntrl:]]'),
  content_type text not null check (length(content_type) between 1 and 100),
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  object_id uuid references objects(id) on delete set null,
  status text not null default 'uploading' check (status in ('uploading', 'ready', 'refused')),
  refuse_reason text check (refuse_reason in ('type_not_allowed', 'secret_in_attachment', 'image_too_large', 'upload_rejected')),
  refuse_rule text check (length(refuse_rule) between 1 and 100),
  width integer check (width >= 1),
  height integer check (height >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  deleted_at timestamptz,
  check ((target_type = 'work_item') = (document_id is null)),
  check (target_type <> 'document' or document_id = target_id),
  check ((status = 'refused') = (refuse_reason is not null)),
  check (refuse_rule is null or refuse_reason = 'secret_in_attachment'),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
-- The attachments of a target (the per-target limits, the comment thread and the item's list).
create index spec_attachments_target_idx on spec_attachments (org_id, target_type, target_id, created_at);
-- A person's uploads (their personal export, OPS-07).
create index spec_attachments_creator_idx on spec_attachments (org_id, created_by);
-- From an object to its attachment (the class's read rule and the verify hooks).
create index spec_attachments_object_idx on spec_attachments (object_id) where object_id is not null;
-- The sweep: rows that are not ready by age, and deleted rows by when they were deleted.
create index spec_attachments_unready_idx on spec_attachments (created_at) where status <> 'ready';
create index spec_attachments_deleted_idx on spec_attachments (deleted_at) where deleted_at is not null;
alter table spec_attachments enable row level security;
alter table spec_attachments force row level security;
create policy org_isolation on spec_attachments
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_attachments as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
