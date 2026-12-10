-- SAG-09: Ask the agent (apps/platform-api/src/specs/agent-chat). A chat per person inside a Specs project: the person
-- asks, the project's agent answers from the specs, the knowledge base and the code, citing its sources, and proposes
-- changes that the person turns into suggestions or work items with a button.
--
-- spec_agent_chats: one chat of one person (user_id) in a project. Chats are personal: every read also filters
-- user_id = the caller, and a chat of someone else answers 404. title is the start of the first question (at most
-- 200 characters). context: { documentId? }, the document the chat was started on. deleted_at is set by Delete chat;
-- the daily `agent_chat.purge` job removes the rows 24 hours later, and removes a chat not updated for
-- SPECS_AGENT_CHAT_RETENTION_DAYS (180). A person's chats go with their account (OPS-07's `agent_chat.person`).
--
-- spec_agent_chat_messages: the person's questions (role 'person', status 'done') and the agent's answers (role
-- 'agent'). An answer is 'streaming' while its turn runs: the instance that holds the runner's events appends text
-- at most every 250 ms and bumps seq, then 'done', 'failed' (error_code) or 'canceled'. At most one streaming answer
-- per chat (the partial unique index). citations: the links the platform made from the answer's markers
-- ([doc:…], [kb:…], [code:…]), only to what the person can read. proposals: the changes the answer proposes, each
-- applied at most once by the person (Suggest this change, Create). max_cost_usd: what a streaming turn reserves in the
-- organisation's daily agent cost (SAG-01's agentSpendToday); cost_usd what it cost. tools_unreachable: the answer was
-- made without the Specs MCP tools. Never logged or audited: text, citations, proposals.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation and platform_roles policies,
-- indexes starting with org_id. Rows go with their project and organisation.
--
-- oauth_clients: the first-party client `nexgile-specs-agent`, which HND-06's `issueInternalAgentToken` issues short-lived
-- `specs:read` access tokens to (never through the authorization endpoint; its redirect URI is not an address).

create table spec_agent_chats (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  title text not null default '' check (char_length(title) <= 200),
  context jsonb not null default '{}' check (jsonb_typeof(context) = 'object' and length(context::text) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table spec_agent_chats enable row level security;
alter table spec_agent_chats force row level security;
create policy org_isolation on spec_agent_chats
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_agent_chats as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
-- A person's chats in a project, newest first (the chat list)
create index spec_agent_chats_list_idx on spec_agent_chats (org_id, project_id, user_id, updated_at desc);
-- A person's chats in the organisation (the daily turn count, the personal export, the account deletion)
create index spec_agent_chats_user_idx on spec_agent_chats (org_id, user_id);
-- Deleted chats and chats past retention (`agent_chat.purge`)
create index spec_agent_chats_deleted_idx on spec_agent_chats (org_id, deleted_at) where deleted_at is not null;
create index spec_agent_chats_updated_idx on spec_agent_chats (org_id, updated_at);

create table spec_agent_chat_messages (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  chat_id uuid not null,
  role text not null check (role in ('person', 'agent')),
  text text not null default '' check (char_length(text) <= 20000),
  status text not null default 'done' check (status in ('streaming', 'done', 'failed', 'canceled')),
  error_code text check (char_length(error_code) <= 40),
  seq integer not null default 0 check (seq >= 0),
  citations jsonb not null default '[]' check (jsonb_typeof(citations) = 'array'),
  proposals jsonb not null default '[]' check (jsonb_typeof(proposals) = 'array'),
  tools_unreachable boolean not null default false,
  tool_calls integer check (tool_calls >= 0),
  max_cost_usd numeric(10, 4) check (max_cost_usd >= 0),
  cost_usd numeric(10, 4) check (cost_usd >= 0),
  model text check (char_length(model) <= 100),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, chat_id) references spec_agent_chats (org_id, id) on delete cascade,
  check (role = 'agent' or (status = 'done' and max_cost_usd is null and cost_usd is null))
);
alter table spec_agent_chat_messages enable row level security;
alter table spec_agent_chat_messages force row level security;
create policy org_isolation on spec_agent_chat_messages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_agent_chat_messages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create index spec_agent_chat_messages_chat_idx on spec_agent_chat_messages (org_id, chat_id, created_at, id);
-- One turn at a time per chat
create unique index spec_agent_chat_messages_one_streaming on spec_agent_chat_messages (org_id, chat_id) where status = 'streaming';
-- The organisation's agent cost of the day: finished turns, and the reservation of the streaming ones
create index spec_agent_chat_messages_finished_idx on spec_agent_chat_messages (org_id, finished_at) where role = 'agent';
create index spec_agent_chat_messages_streaming_idx on spec_agent_chat_messages (org_id, created_at) where status = 'streaming';

insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources)
values ('nexgile-specs-agent', 'first_party', 'Nexgile Ask the agent', '{urn:nexgile:specs-agent}', '{/mcp}')
on conflict (id) do nothing;
