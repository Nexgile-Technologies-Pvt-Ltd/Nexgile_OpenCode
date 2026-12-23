-- RPL-1.2 (#1037): what the agent proposes for the old features of a parity plan (apps/platform-api/src/specs/parity,
-- docs/specs/parity.md).
--
-- parity_proposals: one row for each old feature the agent looked at, the last time it did; the next run begins with the
-- features that have none. features: the features of the new side it found ([{"id", "name"}]; empty: it found no partner).
-- rules: the rules it compared ([{"item": the old rule's item, "result": "same" or "different", "digest": the hash of the
-- old words, "new": [{"id", "feature", "digest"}], "note"}]); ids, hashes and the agent's sentence, never the words of a
-- rule. A proposal pairs and decides nothing: a person accepts or refuses it (state, answered_by). created_by: the
-- person the agent worked for. It goes with its item.
--
-- parity_events: `undone` takes back what one request changed (its batch_id is data.batch). What was there before is in
-- the data of that request's events (`before`).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only.
create table parity_proposals (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  item_id uuid not null,
  state text not null default 'waiting' check (state in ('waiting', 'accepted', 'rejected')),
  features jsonb not null check (jsonb_typeof(features) = 'array' and octet_length(features::text) <= 65536),
  rules jsonb not null check (jsonb_typeof(rules) = 'array' and octet_length(rules::text) <= 1048576),
  note text not null check (char_length(note) between 1 and 500),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  answered_by uuid references users(id) on delete set null,
  answered_at timestamptz,
  unique (org_id, item_id),
  check ((state = 'waiting') = (answered_at is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references parity_items (org_id, id) on delete cascade
);
create index parity_proposals_plan_idx on parity_proposals (org_id, plan_id);
create index parity_proposals_project_idx on parity_proposals (org_id, project_id);
create index parity_proposals_created_by_idx on parity_proposals (created_by) where created_by is not null;
create index parity_proposals_answered_by_idx on parity_proposals (answered_by) where answered_by is not null;
alter table parity_proposals enable row level security;
alter table parity_proposals force row level security;
create policy org_isolation on parity_proposals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_proposals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_proposals as permissive for select to nexgile_backup using (true);

alter table parity_events drop constraint parity_events_kind_check;
alter table parity_events add constraint parity_events_kind_check
  check (kind in ('paired', 'decided', 'drop_asked', 'drop_agreed', 'drop_refused', 'reopened', 'look_again', 'holds_again', 'proof', 'undone')) not valid;
alter table parity_events validate constraint parity_events_kind_check;
