-- DOR-7 (#2312): an agent that people assign a ticket to, or mention in one, and that answers in the ticket
-- (apps/platform-api/src/automations/ticket-starts/, docs/cloud/agents-in-tickets.md).
--
-- ticket_agent_settings: what the agent writes into tickets, for the whole organisation; without a row, all of it.
-- ticket_agent_projects: which tickets of a tracker's project start work. `assigned`, `mentioned`: the two ways. `started_by`: who may
--   (`{"roles": [...], "people": [...]}`, as of a label). `repository_id`: where the work is done; null: the project's usual one.
--   `accounts`: whose accounts the connection's tokens are (`[{"id", "handle", "name"}]`), as the tracker said at `accounts_at`.
--   `problem`: why nothing can be written there, as a code.
-- ticket_agent_news: what a webhook said of a ticket that an agent may have to hear of, once for each change, however many webhooks and
--   deliveries tell it (`address`, `kind`, `change_id`). Ids only, never a text. `held_by`, `held_until`: the job that looks at the ticket.
--   `done_at`, `result`: what became of it. Rows go a month after that.
-- ticket_agent_runs: an agent at work on a ticket: one thread of Cowork (`thread_id`), which goes on in rounds when somebody writes to it
--   after its end. `state`: whether it is at work; one for each ticket at a time. `asked_by`: the member. `text_digest`: the ticket's
--   title and text as the agent knows them; `text_waits`: they changed and it hears of that with the next message. `ended_as`: why the
--   ticket ended it. `follows_status`: false once a person changed the status of the work item. `write_at`: until then nobody
--   else writes its comments: a job does now, or (`write_waits`) the tracker is asked again then.
-- ticket_agent_comments: the comments of the agent, by their id in the tracker. `kind`: the one that changes, a question, the report, or
--   an answer to somebody who may not start work (`account`). `words`: the question, until the round is over. `digest`: what stands
--   there; `said`: how the run stood then, in a word. `tried_at`: it is on its way; when nobody knows whether it arrived, it is looked for before it is written again.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes
-- starting with org_id. Everything goes with the tracker's project; a run goes with its thread. Expand only.
create table ticket_agent_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  writes_status boolean not null default true,
  writes_questions boolean not null default true,
  writes_report boolean not null default true,
  version integer not null default 1 check (version >= 1),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null
);
create table ticket_agent_projects (
  org_id uuid not null references organizations(id) on delete cascade,
  tracker_id uuid not null,
  assigned boolean not null default false,
  mentioned boolean not null default false,
  started_by jsonb not null default '{"roles": ["owner", "admin", "editor"], "people": []}'::jsonb check (jsonb_typeof(started_by) = 'object' and octet_length(started_by::text) <= 8192),
  repository_id uuid,
  accounts jsonb not null default '[]'::jsonb check (jsonb_typeof(accounts) = 'array' and octet_length(accounts::text) <= 8192),
  accounts_at timestamptz,
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  problem_at timestamptz,
  version integer not null default 1 check (version >= 1),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null,
  primary key (org_id, tracker_id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id)
);
create table ticket_agent_news (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  tracker_id uuid not null,
  address text not null check (char_length(address) between 1 and 1000),
  ticket_id text not null check (char_length(ticket_id) between 1 and 100),
  kind text not null check (kind in ('assignee', 'status', 'text', 'comment')),
  change_id text not null check (char_length(change_id) between 1 and 100),
  account text check (char_length(account) between 1 and 255),
  account_name text check (char_length(account_name) between 1 and 255),
  to_account text check (char_length(to_account) between 1 and 255),
  from_account text check (char_length(from_account) between 1 and 255),
  told_at timestamptz not null,
  heard_at timestamptz not null,
  held_by uuid,
  held_until timestamptz,
  done_at timestamptz,
  result text check (result ~ '^[a-z][a-z0-9_]{0,59}$'),
  unique (org_id, address, kind, change_id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade
);
create table ticket_agent_runs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  tracker_id uuid not null,
  address text not null check (char_length(address) between 1 and 1000),
  ticket_id text not null check (char_length(ticket_id) between 1 and 100),
  ticket_key text not null check (char_length(ticket_key) between 1 and 255),
  item_id uuid,
  thread_id uuid not null,
  how text not null check (how in ('assigned', 'mentioned')),
  asked_by uuid references users(id) on delete set null,
  round integer not null default 1 check (round >= 1),
  state text not null default 'working' check (state in ('working', 'ended')),
  ended_as text check (ended_as in ('taken_away', 'closed', 'gone')),
  ended_by text check (char_length(ended_by) between 1 and 255),
  text_digest text not null check (text_digest ~ '^[0-9a-f]{32}$'),
  text_told_at timestamptz,
  text_waits boolean not null default false,
  follows_status boolean not null default true,
  asides jsonb not null default '[]'::jsonb check (jsonb_typeof(asides) = 'array' and octet_length(asides::text) <= 16384),
  write_at timestamptz,
  write_waits boolean not null default false,
  write_failures integer not null default 0 check (write_failures >= 0),
  round_at timestamptz not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, thread_id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete set null (item_id),
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete cascade
);
create unique index ticket_agent_runs_one_idx on ticket_agent_runs (org_id, address, ticket_id) where state = 'working';
create index ticket_agent_runs_ticket_idx on ticket_agent_runs (org_id, address, ticket_id, created_at desc);
create index ticket_agent_runs_tracker_idx on ticket_agent_runs (org_id, tracker_id);
create index ticket_agent_runs_item_idx on ticket_agent_runs (org_id, item_id) where item_id is not null;
create index ticket_agent_runs_asked_by_idx on ticket_agent_runs (asked_by) where asked_by is not null;
create table ticket_agent_comments (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  tracker_id uuid not null,
  address text not null check (char_length(address) between 1 and 1000),
  ticket_id text not null check (char_length(ticket_id) between 1 and 100),
  run_id uuid,
  round integer not null default 1 check (round >= 1),
  kind text not null check (kind in ('status', 'question', 'report', 'refusal')),
  n integer not null default 1 check (n >= 1),
  account text check (char_length(account) between 1 and 255),
  account_name text check (char_length(account_name) between 1 and 255),
  words jsonb check (jsonb_typeof(words) = 'object' and octet_length(words::text) <= 65536),
  answered text check (answered in ('ticket', 'app')),
  external_id text check (char_length(external_id) between 1 and 100),
  state text not null default 'wanted' check (state in ('wanted', 'there', 'gone', 'refused')),
  digest text check (digest ~ '^[0-9a-f]{32}$'),
  said text check (char_length(said) between 1 and 200),
  tried_at timestamptz,
  written_at timestamptz,
  created_at timestamptz not null,
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references ticket_agent_runs (org_id, id) on delete cascade,
  check ((kind = 'refusal') = (run_id is null))
);
create unique index ticket_agent_comments_one_idx on ticket_agent_comments (org_id, run_id, round, kind, n) where run_id is not null;
create unique index ticket_agent_comments_refusal_idx on ticket_agent_comments (org_id, address, ticket_id, account) where run_id is null;
create unique index ticket_agent_comments_there_idx on ticket_agent_comments (org_id, address, external_id) where external_id is not null;
create index ticket_agent_comments_tracker_idx on ticket_agent_comments (org_id, tracker_id);
create index ticket_agent_news_open_idx on ticket_agent_news (org_id, address, ticket_id, told_at, id) where done_at is null;
create index ticket_agent_news_tracker_idx on ticket_agent_news (org_id, tracker_id);
create index ticket_agent_news_done_idx on ticket_agent_news (org_id, done_at) where done_at is not null;
create index ticket_agent_projects_repository_idx on ticket_agent_projects (org_id, repository_id) where repository_id is not null;
create index ticket_agent_projects_updated_by_idx on ticket_agent_projects (updated_by) where updated_by is not null;
create index ticket_agent_settings_updated_by_idx on ticket_agent_settings (updated_by) where updated_by is not null;
do $$
declare t text;
begin
  foreach t in array array['ticket_agent_settings', 'ticket_agent_projects', 'ticket_agent_news', 'ticket_agent_runs', 'ticket_agent_comments'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end $$;
