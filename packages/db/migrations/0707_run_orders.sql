-- WLK-2 (#2284): a text that tells an agent what to do, which an agent of a long recovery run found in what it read
-- (docs/specs/recovery-runs.md#something-odd, apps/platform-api/src/specs/recovery/orders.ts). It has no effect, and people are told of it.
--
-- recovery_orders: quote: the words as they stand there; quote_key: a digest of the place and the words, so that two agents who find the same text
-- make one row. It stands in a file of Knowledge, in a copied ticket (comment: in that comment of it), or in a file of a repository of the project
-- (path, and line where it is known). message_id: the answer that found it; null: a reader of the product, before there was a tree.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit policies,
-- indexes starting with org_id. Everything goes with the run, a row of a file with the file, a row of a ticket with its copied project, a row of the
-- code with the connection of its repository. Expand only.
create table recovery_orders (
  id uuid primary key,
  org_id uuid not null,
  run_id uuid not null,
  message_id uuid,
  file_id uuid,
  file_version integer check (file_version >= 1),
  tracker_id uuid,
  ticket_key text check (char_length(ticket_key) between 1 and 300),
  comment integer check (comment >= 1),
  repository_id uuid,
  path text check (char_length(path) between 1 and 4096),
  line integer check (line >= 1),
  label text not null check (char_length(label) between 1 and 4200),
  quote text not null check (char_length(quote) between 1 and 4000),
  quote_key text not null check (quote_key ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null,
  check (num_nonnulls(file_id, tracker_id, repository_id) = 1 and (tracker_id is null) = (ticket_key is null) and (comment is null or ticket_key is not null)
    and (repository_id is null) = (path is null) and (line is null or path is not null) and (file_version is null or file_id is not null)),
  unique (org_id, run_id, quote_key),
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index recovery_orders_file_idx on recovery_orders (org_id, file_id) where file_id is not null;
create index recovery_orders_tracker_idx on recovery_orders (org_id, tracker_id) where tracker_id is not null;
create index recovery_orders_repository_idx on recovery_orders (org_id, repository_id) where repository_id is not null;
alter table recovery_orders enable row level security;
alter table recovery_orders force row level security;
create policy org_isolation on recovery_orders
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_orders as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_orders as permissive for select to nexgile_backup using (true);
create policy area_limit on recovery_orders as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.recovery_runs parent where parent.org_id = recovery_orders.org_id and parent.id = recovery_orders.run_id));
