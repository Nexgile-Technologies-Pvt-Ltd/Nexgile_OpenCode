-- SAF-2 (#2034): trying the content rules of an organisation on a text (apps/platform-api/src/studio/content-rules, docs/agents/content-rules.md).
-- A text that somebody tries is in no table. What is stored is an example: a text that somebody keeps, and what has to become of it.
--
-- studio_rule_examples: one row for each example. `example_encrypted`: the text, the place, what must be hidden and what follows, as JSON with the
-- organisation's key, because it can be a real letter. `chars`: how long the text is, for the limit of all of them. `beginning`, `beginning_number`:
-- the ready beginning with which it came (a bank, a shop), so that nobody gets it twice. `revision` counts its changes.
--
-- studio_content_rules.examples_*: how the examples were when a version was approved, and why it was approved though one was broken.
--
-- studio_runtime_orders.kind: `text`, for a text that a Runtime tries in the network of its company. The text is locked for the Runtime alone.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- keys and indexes starting with org_id. Expand only: one new table, four new columns that may be empty, and one more word in a check.
create table studio_rule_examples (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  revision integer not null check (revision >= 1),
  example_encrypted bytea not null check (octet_length(example_encrypted) <= 1048576),
  chars integer not null check (chars between 1 and 5000),
  beginning text check (beginning ~ '^[a-z][a-z0-9-]{0,39}$'),
  beginning_number integer check (beginning_number between 1 and 1000),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null,
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  check ((beginning is null) = (beginning_number is null))
);
create unique index studio_rule_examples_beginning on studio_rule_examples (org_id, beginning, beginning_number) where beginning is not null;
alter table studio_rule_examples enable row level security;
alter table studio_rule_examples force row level security;
create policy org_isolation on studio_rule_examples
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_rule_examples as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_rule_examples as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_rule_examples as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table studio_content_rules add column examples_of integer check (examples_of >= 0);
alter table studio_content_rules add column examples_broken integer check (examples_broken >= 0);
alter table studio_content_rules add column examples_not_run integer check (examples_not_run >= 0);
alter table studio_content_rules add column examples_words text check (length(examples_words) <= 2000);

alter table studio_runtime_orders drop constraint studio_runtime_orders_kind_check;
alter table studio_runtime_orders add constraint studio_runtime_orders_kind_check check (kind in ('try', 'tests', 'judge', 'tables', 'simulate', 'text')) not valid;
alter table studio_runtime_orders validate constraint studio_runtime_orders_kind_check;
