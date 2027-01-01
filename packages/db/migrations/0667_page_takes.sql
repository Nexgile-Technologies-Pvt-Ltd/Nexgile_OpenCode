-- BIG-3 (#2267): many pages that an agent wrote, taken over with one press, and taken back for a day (apps/platform-api/src/specs/page-takes,
-- docs/specs/ask-the-agent.md, "Take over what the agent wrote").
--
-- page_takes: one press. taken_by: who pressed. chat_id, message_id, run_id: where, as far as it is still there; is_sent: on the pages that were sent to them. state: `working` while the server makes
-- the pages, `done`, `undoing` while it takes them back, `undone`. worked_at: when it last got on: a press that stands still is taken up again.
--
-- page_take_pages: its pages in the order in which they are made. message_id and proposal_id: the card. state: `waiting`, `taken`, `flagged` (it got a
-- flag since), `failed` (problem: why), `back` (taken back) and `stays` (it could not be: stays says why). document_id, spec_id: what was made; revision:
-- the text as it was made; folders: the folders that were made for it; drawn: `[{id, position, what}]`, what was there before and went under it, or
-- became its design. is_change: a page that existed is changed (document_id), by suggestion_ids; by_press: the press put them on the page, so that they go
-- with it; held_by, held_until: one server at a time works on such a change, which takes several transactions. settled_at: the search and the counts of the project know it.
--
-- page_sends: a page of an answer that one person sent to another one, who reads it and may take it over; one person at a time. sent_by: who sent it last.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project. Expand only.
create table page_takes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  taken_by uuid references users (id) on delete set null,
  chat_id uuid,
  message_id uuid,
  run_id uuid,
  is_sent boolean not null default false,
  state text not null default 'working' check (state in ('working', 'done', 'undoing', 'undone')),
  created_at timestamptz not null default now(),
  worked_at timestamptz not null default now(),
  done_at timestamptz,
  undone_at timestamptz,
  check (state in ('working') or done_at is not null),
  check ((undone_at is not null) = (state = 'undone')),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, chat_id) references spec_agent_chats (org_id, id) on delete set null (chat_id),
  foreign key (org_id, message_id) references spec_agent_chat_messages (org_id, id) on delete set null (message_id),
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete set null (run_id)
);
create index page_takes_project_idx on page_takes (org_id, project_id, created_at desc);
create index page_takes_chat_idx on page_takes (org_id, chat_id, created_at desc) where chat_id is not null;
create index page_takes_sent_idx on page_takes (org_id, project_id, taken_by, created_at desc) where is_sent;
create index page_takes_message_idx on page_takes (org_id, message_id) where message_id is not null;
create index page_takes_run_idx on page_takes (org_id, run_id, created_at desc) where run_id is not null;
create index page_takes_taken_by_idx on page_takes (taken_by) where taken_by is not null;
alter table page_takes enable row level security;
alter table page_takes force row level security;
create policy org_isolation on page_takes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on page_takes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on page_takes as permissive for select to nexgile_backup using (true);
create policy area_limit on page_takes as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]) or taken_by = (select public.area_viewer()));

create table page_take_pages (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  take_id uuid not null,
  position integer not null check (position >= 0),
  message_id uuid,
  proposal_id text not null check (proposal_id ~ '^p[0-9]{1,2}$'),
  document_type text not null check (char_length(document_type) between 1 and 40),
  title text not null check (char_length(title) <= 200),
  is_change boolean not null default false,
  suggestion_ids uuid[] not null default '{}' check (cardinality(suggestion_ids) <= 200),
  by_press boolean not null default false,
  held_by uuid,
  held_until timestamptz,
  state text not null default 'waiting' check (state in ('waiting', 'taken', 'flagged', 'failed', 'back', 'stays')),
  problem jsonb check (jsonb_typeof(problem) = 'object' and octet_length(problem::text) <= 1000),
  flag jsonb check (jsonb_typeof(flag) = 'object' and octet_length(flag::text) <= 8000),
  stays text[] not null default '{}' check (cardinality(stays) <= 10),
  document_id uuid,
  spec_id uuid,
  revision bigint,
  folders uuid[] not null default '{}' check (cardinality(folders) <= 100),
  drawn jsonb not null default '[]'::jsonb check (jsonb_typeof(drawn) = 'array'),
  taken_at timestamptz,
  settled_at timestamptz,
  back_at timestamptz,
  unique (org_id, id),
  unique (org_id, take_id, position),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, take_id) references page_takes (org_id, id) on delete cascade,
  foreign key (org_id, message_id) references spec_agent_chat_messages (org_id, id) on delete set null (message_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete set null (spec_id)
);
create index page_take_pages_message_idx on page_take_pages (org_id, message_id) where message_id is not null;
create index page_take_pages_document_idx on page_take_pages (org_id, document_id) where document_id is not null;
create index page_take_pages_spec_idx on page_take_pages (org_id, spec_id) where spec_id is not null;
create index page_take_pages_project_idx on page_take_pages (org_id, project_id);
-- of two presses at the same moment one has each page
create unique index page_take_pages_once on page_take_pages (org_id, message_id, proposal_id) where state in ('waiting', 'taken', 'stays');
alter table page_take_pages enable row level security;
alter table page_take_pages force row level security;
create policy org_isolation on page_take_pages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on page_take_pages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on page_take_pages as permissive for select to nexgile_backup using (true);
create policy area_limit on page_take_pages as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from page_takes parent where parent.org_id = page_take_pages.org_id and parent.id = page_take_pages.take_id));

create table page_sends (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  message_id uuid not null,
  proposal_id text not null check (proposal_id ~ '^p[0-9]{1,2}$'),
  sent_by uuid references users (id) on delete set null,
  sent_to uuid not null references users (id) on delete cascade,
  sent_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, message_id, proposal_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, message_id) references spec_agent_chat_messages (org_id, id) on delete cascade
);
create index page_sends_to_idx on page_sends (org_id, project_id, sent_to, sent_at desc);
create index page_sends_sent_to_idx on page_sends (sent_to);
create index page_sends_sent_by_idx on page_sends (sent_by) where sent_by is not null;
alter table page_sends enable row level security;
alter table page_sends force row level security;
create policy org_isolation on page_sends
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on page_sends as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on page_sends as permissive for select to nexgile_backup using (true);
create policy area_limit on page_sends as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]) or (select public.area_viewer()) in (sent_to, sent_by));
