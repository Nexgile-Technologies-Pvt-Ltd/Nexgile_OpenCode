-- USE-10 (#2474): what people asked on the page Ask of the company map (docs/cloud/company-map-ask.md), for 90 days and for themselves alone.
--
-- company_map_asked: one question of one person. id: made by whoever asks, so that the same question sent twice is answered once. question: as it was asked, with a sign where a
--   rule for messages hid something. question_key: a digest of its words and of the question that it went on from, by which the same question is found again. follows: that
--   question. state: running, or how it ended: card (it has a number or rows), none (it cannot be answered), which (it can mean several things), no (the source gave no answer),
--   failed. reasons: why it cannot be answered, by kind. plan: how it was counted, with two statements, what was said about their rows, and which notes were used: never a
--   number or a row, and nothing that the model said about them. plan_notes: a digest of those notes as they were, so that another meaning is not counted the old way.
--   held_by, held_until: which copy of the service answers it now: when that one is gone, another one takes over. model, rounds, usd: what it took.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- A question goes with its person, and with the source that it was counted in. Expand only: a new table that the release before this one does not know.
create table company_map_asked (
  org_id uuid not null,
  id uuid not null,
  person_id uuid not null references users (id) on delete cascade,
  question text not null check (char_length(question) between 1 and 8000),
  question_key text not null check (char_length(question_key) = 64),
  follows uuid,
  state text not null check (state in ('running', 'card', 'none', 'which', 'no', 'failed')),
  reasons jsonb check (jsonb_typeof(reasons) = 'array'),
  connection_id uuid,
  plan jsonb check (jsonb_typeof(plan) = 'object'),
  plan_notes text check (char_length(plan_notes) = 64),
  held_by uuid,
  held_until timestamptz,
  model text check (char_length(model) between 1 and 300),
  rounds integer not null default 0 check (rounds >= 0),
  usd numeric(14, 6) check (usd >= 0),
  created_at timestamptz not null,
  ended_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, follows) references company_map_asked (org_id, id) on delete set null (follows),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade,
  check ((state = 'running') = (held_by is not null)),
  check ((state = 'running') = (held_until is not null)),
  check ((state = 'running') = (ended_at is null)),
  check ((plan is null) = (connection_id is null))
);
create index company_map_asked_person_idx on company_map_asked (org_id, person_id, created_at desc, id desc);
create index company_map_asked_same_idx on company_map_asked (org_id, person_id, question_key, created_at desc);
create index company_map_asked_follows_idx on company_map_asked (org_id, follows) where follows is not null;
create index company_map_asked_connection_idx on company_map_asked (org_id, connection_id) where connection_id is not null;
create index company_map_asked_user_idx on company_map_asked (person_id);
create index company_map_asked_created_idx on company_map_asked (created_at);

alter table company_map_asked enable row level security;
alter table company_map_asked force row level security;
create policy org_isolation on company_map_asked using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_asked as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_asked as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_asked as restrictive for select to nexgile_app using ((select public.guest_open()));
