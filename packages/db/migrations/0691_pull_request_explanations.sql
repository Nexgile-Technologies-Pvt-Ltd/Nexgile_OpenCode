-- PRQ-4 (docs/cloud/read-pull-requests.md): the explanation of a pull request, that a model wrote.
--
-- One row for each commit that somebody asked about. `state`: `waiting` for the job, `writing` until `held_until` by one program, `written`, or `failed`
-- with its `problem`. `content` holds the sentences with the places in the difference that show them, each with a fingerprint of its lines and without the
-- lines; it stays while a new one is written. `asked_by` is whoever opened the page first, or asked for it again. `cost_usd` is what the model cost.
--
-- It goes with its pull request (`pull_requests.sweep`), and an older commit's when a newer one is written.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Expand only.
create table pull_request_explanations (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  pull_request_id uuid not null,
  head_sha text not null check (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  state text not null check (state in ('waiting', 'writing', 'written', 'failed')),
  problem text check (char_length(problem) between 1 and 60),
  content jsonb check (jsonb_typeof(content) = 'object'),
  model text check (char_length(model) between 1 and 200),
  tokens_in bigint not null default 0 check (tokens_in >= 0),
  tokens_out bigint not null default 0 check (tokens_out >= 0),
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  tries smallint not null default 0 check (tries >= 0),
  held_until timestamptz,
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  written_at timestamptz,
  unique (org_id, pull_request_id, head_sha),
  foreign key (org_id, pull_request_id) references pull_requests (org_id, id) on delete cascade,
  check ((content is null) = (written_at is null)),
  check (state <> 'written' or content is not null),
  check ((state = 'failed') = (problem is not null)),
  check ((state = 'writing') = (held_until is not null))
);
create index pull_request_explanations_asked_by_idx on pull_request_explanations (asked_by) where asked_by is not null;

do $$
begin
  alter table pull_request_explanations enable row level security;
  alter table pull_request_explanations force row level security;
  create policy org_isolation on pull_request_explanations using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
  create policy platform_roles on pull_request_explanations as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
  create policy backup_read on pull_request_explanations as permissive for select to nexgile_backup using (true);
  create policy guest_limit on pull_request_explanations as restrictive for select to nexgile_app using ((select public.guest_open()));
end $$;
