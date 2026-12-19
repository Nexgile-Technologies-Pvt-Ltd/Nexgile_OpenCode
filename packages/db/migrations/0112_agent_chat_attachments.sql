-- AGT-4.2: files a person attaches to an Ask the agent question (apps/platform-api/src/specs/agent-chat/attachments.ts).
--
-- spec_agent_chat_attachments: one file of one chat, uploaded by the chat's owner (user_id) through PLT-17's signed PUT
-- (the bytes are an `objects` row of class `agent_chat_attachment`, owner_ref `agent_chat:<chatId>`), at most 25 MB,
-- of the knowledge formats (PDF, Word, PowerPoint, Excel, CSV, Markdown, text, HTML) or an image (PNG, JPEG, GIF, WebP).
-- status: 'uploading' until storage.verify makes the object ready, 'processing' while `agent_chat.attachments.extract`
-- converts it with the knowledge module's extractor, then 'ready' (text: the Markdown, or the line naming an image;
-- width and height for an image), 'refused' (reason 'upload_rejected', or 'secret_in_attachment:<rule>:<line>', never
-- the value; the file is deleted) or 'failed' (reason 'timeout', 'too_large' or 'convert_error'). message_id: the
-- question it was sent with (null until then: at most 20 unsent per chat, and a question takes at most 20). Chats are
-- personal: every read also filters user_id = the caller, and the rows go with their chat (Delete chat, then the daily
-- `agent_chat.purge` 24 hours later, which also deletes the files) and with their owner's account. object_id is set
-- null once PLT-17 removed the object's row. Never logged or audited: name, text.
--
-- spec_agent_chat_messages.attachments: what a question's attachment chips show ([{ id, name, contentType, sizeBytes,
-- width, height }], 1 to 20), written when the question is sent; null for answers and for questions without any.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id (the object index is by object_id alone: PLT-17's hooks and the sweep look an
-- object up across organisations as the system role).

create table spec_agent_chat_attachments (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  chat_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  message_id uuid,
  object_id uuid references objects(id) on delete set null,
  name text not null check (char_length(name) between 1 and 200),
  content_type text not null check (char_length(content_type) <= 100),
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'uploading' check (status in ('uploading', 'processing', 'ready', 'refused', 'failed')),
  reason text check (char_length(reason) <= 200),
  text text check (char_length(text) <= 2000000),
  width integer check (width >= 0),
  height integer check (height >= 0),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, chat_id) references spec_agent_chats (org_id, id) on delete cascade,
  foreign key (org_id, message_id) references spec_agent_chat_messages (org_id, id) on delete cascade,
  check (status = 'ready' or text is null)
);
alter table spec_agent_chat_attachments enable row level security;
alter table spec_agent_chat_attachments force row level security;
create policy org_isolation on spec_agent_chat_attachments
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_agent_chat_attachments as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_agent_chat_attachments as permissive for select to nexgile_backup using (true);
-- A chat's attachments (the unsent ones of the box, a question's, the purge with the chat)
create index spec_agent_chat_attachments_chat_idx on spec_agent_chat_attachments (org_id, chat_id, created_at);
-- A person's attachments (the personal export)
create index spec_agent_chat_attachments_user_idx on spec_agent_chat_attachments (org_id, user_id);
-- The attachment of an object (the class's hooks; the sweep of objects without a row)
create index spec_agent_chat_attachments_object_idx on spec_agent_chat_attachments (object_id) where object_id is not null;
-- A question's attachments
create index spec_agent_chat_attachments_message_idx on spec_agent_chat_attachments (org_id, message_id) where message_id is not null;

alter table spec_agent_chat_messages
  add column attachments jsonb check (attachments is null or (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) between 1 and 20 and length(attachments::text) <= 64000));
