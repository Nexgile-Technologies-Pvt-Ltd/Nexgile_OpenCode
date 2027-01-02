-- USE-9 (#2473): the numbers of the company map that an API token may ask (docs/cloud/company-map-as-code.md, apps/platform-api/src/company-map/numbers/chosen.ts).
--
-- number_id: the id of an entry of the kind number; the map knows no row for one that somebody takes out. split_by: the fields by which the token may split it,
--   such as customer.region. adds: what the number was made of when it was chosen, as tables, columns and sources of the map (never a value): with something
--   new in it, the token does not get it until somebody chooses it anew. named_by: in whose name the token asks, with the rights of that person at that moment.
--   When they leave the organisation its rows go with them: somebody who comes back later does not open them again in silence.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, indexes
-- starting with org_id or for a foreign key. Expand only.
create table api_token_numbers (
  org_id uuid not null references organizations(id) on delete cascade,
  token_id uuid not null references api_tokens(id) on delete cascade,
  number_id text collate "C" not null check (number_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  split_by text[] not null default '{}' check (cardinality(split_by) <= 20),
  adds text[] not null check (cardinality(adds) between 1 and 1000),
  named_by uuid not null,
  named_at timestamptz not null default now(),
  primary key (org_id, token_id, number_id),
  foreign key (org_id, named_by) references memberships (org_id, user_id) on delete cascade
);
create index api_token_numbers_token_idx on api_token_numbers (token_id);
create index api_token_numbers_named_by_idx on api_token_numbers (org_id, named_by);
alter table api_token_numbers enable row level security;
alter table api_token_numbers force row level security;
create policy org_isolation on api_token_numbers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on api_token_numbers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on api_token_numbers as permissive for select to nexgile_backup using (true);
create policy guest_limit on api_token_numbers as restrictive for select to nexgile_app using ((select public.guest_open()));
