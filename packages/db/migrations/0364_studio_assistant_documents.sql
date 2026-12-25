-- STU-3 (#1404): a written procedure as the start of a chat with Studio's assistant (apps/platform-api/src/studio/assistant/documents.ts and
-- reading.ts, docs/agents/assistant.md).
--
-- studio_chat_documents: what a person gave to the assistant: the text of the file and never the file itself. A form feed stands between two
-- pages. It waits without a chat until the person sends the message that takes it, and one that no message takes goes a day later
-- (`studio.assistant.purge`).
--
-- studio_chat_readings: what the model answered to each question about the documents of a chat, by the digest of the question, so that a
-- reading that broke off asks and pays only for what is missing.
--
-- studio_chats.found: the rules and objects that were found in these documents, each with its sentence, as JSON. It belongs to the documents
-- in `found_in`. Nothing of it is in the map or in the project before a person takes a draft that has it.
--
-- studio_chat_messages.reading: how far an answer is with the documents (`{done, of, rules}`). reading_cost_usd: what of cost_usd the
-- reading cost.
--
-- Tenant convention as in 0363. Everything goes with its chat, with the project, with the person's account and with the organisation.
-- Expand only: two new tables and four new columns.
create table studio_chat_documents (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  chat_id uuid,
  message_id uuid,
  name text not null check (length(name) between 1 and 210),
  content text not null check (length(content) between 1 and 800000),
  -- its length, so that a list does not read the text; as a program counts it, so it can be more than the database counts
  chars integer not null check (chars >= 1),
  -- null: this kind of file has no pages
  pages integer check (pages >= 1),
  -- pages that are pictures: nothing of them is in `content`
  scanned integer not null default 0 check (scanned >= 0),
  -- among the documents of its message
  place smallint not null default 0 check (place >= 0),
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, chat_id) references studio_chats (org_id, id) on delete cascade,
  foreign key (org_id, message_id) references studio_chat_messages (org_id, id) on delete cascade,
  check ((chat_id is null) = (message_id is null))
);
create index studio_chat_documents_of_chat on studio_chat_documents (org_id, chat_id, created_at, id) where chat_id is not null;
create index studio_chat_documents_of_message on studio_chat_documents (org_id, message_id) where message_id is not null;
create index studio_chat_documents_of_project on studio_chat_documents (org_id, project_id);
-- The daily job that takes away what nobody sent, across organisations.
create index studio_chat_documents_waiting on studio_chat_documents (created_at) where chat_id is null;
alter table studio_chat_documents enable row level security;
alter table studio_chat_documents force row level security;
create policy org_isolation on studio_chat_documents
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_chat_documents as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_chat_documents as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_chat_documents as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_chat_readings (
  org_id uuid not null,
  chat_id uuid not null,
  question text not null check (question ~ '^sha256:[0-9a-f]{64}$'),
  -- null: twice no answer that could be read
  answer text check (length(answer) <= 1000000),
  model text check (length(model) <= 200),
  created_at timestamptz not null default now(),
  primary key (org_id, chat_id, question),
  foreign key (org_id, chat_id) references studio_chats (org_id, id) on delete cascade,
  check ((answer is null) = (model is null))
);
alter table studio_chat_readings enable row level security;
alter table studio_chat_readings force row level security;
create policy org_isolation on studio_chat_readings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_chat_readings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_chat_readings as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_chat_readings as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table studio_chats
  -- `json` and not `jsonb`: the fields of an entry stay in the order of its file
  add column found json check (octet_length(found::text) <= 33554432),
  add column found_in uuid[];
alter table studio_chat_messages
  add column reading jsonb check (jsonb_typeof(reading) = 'object'),
  add column reading_cost_usd numeric(10, 4) not null default 0 check (reading_cost_usd >= 0);
