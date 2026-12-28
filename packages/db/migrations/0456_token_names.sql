-- OPN-1 (#2057): the record of what a program did with an API token names the token and its person, also after the token is gone
-- (docs/agents/studio-for-programs.md, docs/cloud/audit-log.md).
--
-- ended_api_tokens: the name of a token that ended. `api_tokens.cleanup` deletes the row of a token 30 days after its end, with its hash, its
-- scopes and where it was used from, and leaves this: an audit row holds only the id of the token. `user_id` is null for a service token. What
-- somebody called their token goes with the person.
--
-- studio_versions.token_id, studio_releases.asked_token_id, studio_runtime_orders.token_id, studio_test_reports.token_id: the token through
-- which the person saved the version, asked for the release, gave the order (a test, a try), or added the report. Null: they did it in Studio. No foreign key, because the token's own row goes.
--
-- api_token_name: what the token is called, of either table.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, an
-- index that starts with org_id. Expand only: one new table, one new function, four new columns that may be null.
create table ended_api_tokens (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  user_id uuid references users(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  ended_at timestamptz not null,
  primary key (org_id, id)
);
create index ended_api_tokens_user_idx on ended_api_tokens (user_id) where user_id is not null;
alter table ended_api_tokens enable row level security;
alter table ended_api_tokens force row level security;
create policy org_isolation on ended_api_tokens
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on ended_api_tokens as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on ended_api_tokens as permissive for select to nexgile_backup using (true);
create policy guest_limit on ended_api_tokens as restrictive for select to nexgile_app using ((select public.guest_open()));

create function api_token_name(p_org uuid, p_token uuid) returns text
language sql stable parallel safe set search_path = pg_catalog, public as $$
  select coalesce((select t.name from public.api_tokens t where t.org_id = p_org and t.id = p_token), (select e.name from public.ended_api_tokens e where e.org_id = p_org and e.id = p_token))
$$;
revoke all on function api_token_name(uuid, uuid) from public;
grant execute on function api_token_name(uuid, uuid) to nexgile_app, nexgile_system;

alter table studio_versions add column token_id uuid;
alter table studio_releases add column asked_token_id uuid;
alter table studio_runtime_orders add column token_id uuid;
alter table studio_test_reports add column token_id uuid;
