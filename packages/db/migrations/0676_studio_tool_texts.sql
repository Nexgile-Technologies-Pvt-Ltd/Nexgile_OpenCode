-- TOL-3 (#2152): better texts for the tools out of a service (apps/platform-api/src/studio/tool-texts, docs/agents/tool-texts.md).
--
-- studio_tool_text_rounds: a model proposes other titles, descriptions and words for the calls of one file of a service, or of one MCP server.
-- There is one round for each of them; the next one takes its place. `chat_id`: the answer of Studio's assistant that does the work now,
-- or did it last, so that a round has the same limits of money and time, the same place in line, the same record and the same end as
-- every other answer. `work`: what that answer does. `measure`: the questions of the last measure with what was chosen, as JSON.
--
-- studio_tool_text_proposals: one row for each call of a round: what it said when the round began (`before`), and what the model proposes.
-- `waiting`: not asked yet, so a round that was stopped goes on with these. `none`: the model had nothing to say. Nothing of a proposal is
-- in the map or in the project before a person takes it over.
--
-- studio_chats.purpose: 'texts' for the answers of a round. They are no conversation, so no list of chats has them.
--
-- Tenant convention as in 0364. Everything goes with the project and with the organisation. When the person's account is deleted, the
-- proposals stay with the project, without the person.
-- Expand only: two new tables and one new column.
alter table studio_chats add column purpose text check (purpose in ('texts'));

create table studio_tool_text_rounds (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  source_kind text not null check (source_kind in ('service', 'tool')),
  source_ref text not null check (length(source_ref) between 1 and 1000),
  language text not null check (language in ('en', 'de')),
  chat_id uuid,
  work text not null check (work in ('propose', 'measure')),
  started_by uuid references users(id) on delete set null,
  started_at timestamptz not null default now(),
  -- of all its answers together
  cost_usd numeric(12, 4) not null default 0 check (cost_usd >= 0),
  measure json check (measure is null or octet_length(measure::text) <= 262144),
  measured_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, chat_id) references studio_chats (org_id, id) on delete set null (chat_id),
  check ((measure is null) = (measured_at is null))
);
create unique index studio_tool_text_rounds_of_source on studio_tool_text_rounds (org_id, project_id, source_kind, md5(source_ref));
create index studio_tool_text_rounds_of_chat on studio_tool_text_rounds (org_id, chat_id) where chat_id is not null;
create index studio_tool_text_rounds_started_by on studio_tool_text_rounds (started_by) where started_by is not null;
alter table studio_tool_text_rounds enable row level security;
alter table studio_tool_text_rounds force row level security;
create policy org_isolation on studio_tool_text_rounds
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_tool_text_rounds as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_tool_text_rounds as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_tool_text_rounds as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_tool_text_proposals (
  org_id uuid not null references organizations(id) on delete cascade,
  round_id uuid not null,
  kind text not null check (kind in ('read', 'action')),
  -- Compared byte by byte, as the paths of a package. It follows when the entry gets another name.
  entry_id text collate "C" not null check (length(entry_id) between 1 and 64),
  -- what the call is called and says when the round began: `{id, texts}`
  before json not null check (octet_length(before::text) <= 262144),
  state text not null default 'waiting' check (state in ('waiting', 'none', 'open', 'taken', 'left')),
  proposal json check (proposal is null or octet_length(proposal::text) <= 262144),
  model text check (length(model) between 1 and 200),
  answered_at timestamptz,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  primary key (org_id, round_id, kind, entry_id),
  foreign key (org_id, round_id) references studio_tool_text_rounds (org_id, id) on delete cascade,
  check ((state in ('waiting', 'none')) = (proposal is null)),
  check ((state in ('taken', 'left')) = (decided_at is not null))
);
create index studio_tool_text_proposals_decided_by on studio_tool_text_proposals (decided_by) where decided_by is not null;
alter table studio_tool_text_proposals enable row level security;
alter table studio_tool_text_proposals force row level security;
create policy org_isolation on studio_tool_text_proposals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_tool_text_proposals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_tool_text_proposals as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_tool_text_proposals as restrictive for select to nexgile_app using ((select public.guest_open()));
