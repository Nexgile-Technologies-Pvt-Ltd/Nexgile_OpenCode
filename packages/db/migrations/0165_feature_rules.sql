-- IMP-3 (#1026): the rules of the feature documents, and which spec changes which of them
-- (apps/platform-api/src/specs/feature-rules.ts, docs/specs/features.md).
--
-- feature_rules: one row for each line of a feature document's "Requirements" and "Behaviour and rules" sections, read
-- again after each revision of the document (`spec_documents.rules_revision` is the revision the rows were read at,
-- null before the first reading), so that a rule stays the same row while its words change. ref: its stable id when
-- the line begins with one (`REQ-BIL-014`). text: its words as they read, at most 4,000 characters. position: its
-- place among the document's rules. live_since and live_spec_id: when the finished spec that gave it these words was
-- finished, null for a rule nobody changed through a spec. gone_at: its line left the text; retired_at, retired_reason
-- and retired_spec_id: it left with a finished spec that removes or replaces it (replaced_by: the rule in its place).
-- A row that is gone and not retired (a line deleted by hand) is dropped after 30 days, so an undo finds it again.
--
-- spec_rule_changes: a criterion of a spec (its id, as test_case_criteria holds it) changes, replaces or removes a rule
-- of a feature the spec changes. status `proposed`: the drafting agent proposed it, a person has not accepted it; only
-- `active` ones count. criterion_text: the criterion's words when they were last read, so that the link follows its
-- sentence when the document is renumbered or reworded (in the transaction that stores the new text);
-- criterion_gone_at: the document has no such criterion any more. landed_at: the finished spec's change is in the feature's text. Where a change stands (planned,
-- in work, finished, canceled) is worked out from the spec's workflow and work items when it is read, never stored.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. A rule goes with its document, a change with its spec or its rule; a purged
-- spec leaves the rule's dates and reason. Expand only: new tables and a new nullable column nothing before this
-- release reads.
alter table spec_documents add column if not exists rules_revision bigint;

create table feature_rules (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  ref text check (char_length(ref) between 5 and 80),
  text text not null check (char_length(text) <= 4000),
  section text not null check (section in ('requirements', 'behaviour')),
  heading text check (char_length(heading) <= 200),
  position integer not null check (position >= 0),
  live_since timestamptz,
  live_spec_id uuid,
  gone_at timestamptz,
  retired_at timestamptz,
  retired_reason text check (char_length(retired_reason) <= 1000),
  retired_spec_id uuid,
  replaced_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check (retired_at is null or gone_at is not null),
  check (retired_at is not null or (retired_reason is null and retired_spec_id is null and replaced_by is null)),
  check (live_spec_id is null or live_since is not null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, live_spec_id) references specs (org_id, id) on delete set null (live_spec_id),
  foreign key (org_id, retired_spec_id) references specs (org_id, id) on delete set null (retired_spec_id),
  foreign key (org_id, replaced_by) references feature_rules (org_id, id) on delete set null (replaced_by)
);
create index feature_rules_document_idx on feature_rules (org_id, document_id, position);
create index feature_rules_project_idx on feature_rules (org_id, project_id);
create index feature_rules_live_spec_idx on feature_rules (org_id, live_spec_id) where live_spec_id is not null;
create index feature_rules_retired_spec_idx on feature_rules (org_id, retired_spec_id) where retired_spec_id is not null;
create index feature_rules_replaced_by_idx on feature_rules (org_id, replaced_by) where replaced_by is not null;
alter table feature_rules enable row level security;
alter table feature_rules force row level security;
create policy org_isolation on feature_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_rules as permissive for select to nexgile_backup using (true);

create table spec_rule_changes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  criterion_id text not null check (criterion_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$'),
  criterion_text text not null default '' check (char_length(criterion_text) <= 1000),
  criterion_gone_at timestamptz,
  rule_id uuid not null,
  action text not null check (action in ('change', 'replace', 'remove')),
  reason text check (char_length(reason) between 1 and 1000),
  status text not null default 'active' check (status in ('proposed', 'active')),
  landed_at timestamptz,
  source text not null default 'person' check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  source_ref text check (char_length(source_ref) between 1 and 200),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check (landed_at is null or status = 'active'),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete cascade
);
create unique index spec_rule_changes_place_key on spec_rule_changes (org_id, spec_id, criterion_id, rule_id) where criterion_gone_at is null;
create index spec_rule_changes_spec_idx on spec_rule_changes (org_id, spec_id);
create index spec_rule_changes_rule_idx on spec_rule_changes (org_id, rule_id);
create index spec_rule_changes_project_idx on spec_rule_changes (org_id, project_id);
create index spec_rule_changes_created_by_idx on spec_rule_changes (created_by) where created_by is not null;
alter table spec_rule_changes enable row level security;
alter table spec_rule_changes force row level security;
create policy org_isolation on spec_rule_changes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_rule_changes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_rule_changes as permissive for select to nexgile_backup using (true);
