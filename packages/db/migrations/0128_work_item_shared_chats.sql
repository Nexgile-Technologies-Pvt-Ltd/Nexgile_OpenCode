-- AGT-6 (#654): Ask the agent chats shared on work items (apps/platform-api/src/specs/agent-chat/shares.ts).
--
-- A chat is personal (SAG-09) until its owner shares it on a work item of its project: then a read-only copy of its
-- messages as they are at that moment (`messages`, `@nexgile/platform-client`'s `SharedAgentChatMessage[]`: role,
-- text, status, citations, the skills' titles and the time; at most 400,000 characters of text, checked by the
-- service) is shown on the item to everyone who may open it, and the chat's agent and coding agents read it with
-- `read_shared_chats`. Sharing the chat on the item again replaces the copy (one row per item and chat). The owner,
-- or the project's Admins and Owners, unshare it: the row is deleted.
--
-- The copy is the project's content from then on: it stays when the chat is deleted or purged (`chat_id` has no
-- foreign key) and goes with the work item (deleted with it) and the project; `shared_by` is set to null when the
-- person is deleted. It is not part of the owner's personal export.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, keys starting with org_id. Expand only: a new table nothing before this release reads.
create table spec_work_item_shared_chats (
  id uuid not null,
  org_id uuid not null,
  project_id uuid not null,
  item_id uuid not null,
  chat_id uuid not null,
  title text not null check (char_length(title) <= 200),
  message_count integer not null check (message_count between 1 and 200),
  messages jsonb not null check (jsonb_typeof(messages) = 'array' and jsonb_array_length(messages) = message_count),
  text_chars integer not null check (text_chars between 0 and 400000),
  shared_by uuid references users (id) on delete set null,
  shared_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, item_id, chat_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade
);
create index spec_work_item_shared_chats_chat on spec_work_item_shared_chats (org_id, chat_id);
alter table spec_work_item_shared_chats enable row level security;
alter table spec_work_item_shared_chats force row level security;
create policy org_isolation on spec_work_item_shared_chats
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_work_item_shared_chats as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_work_item_shared_chats as permissive for select to nexgile_backup using (true);
