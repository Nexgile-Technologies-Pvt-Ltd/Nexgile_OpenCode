-- ACR-5 (#2460): who sees which rows of a database that a chat can ask (docs/cloud/data-rows.md).
--
-- data_connections.row_rules: how a question gets only the rows of whoever asks, and for which tables. `{"by": "everyone"}`: everybody gets the same rows, as before.
--
-- data_tables.state: `own_rows`: it can be asked, and gives the rows of the person; `rows_not_set`: nobody has said whose rows they are, so it is closed. The release before this one
--   asks only tables that are `seen`, so it asks none of these. It also works the states out without the rules: data_tables_rows_guard keeps it from opening a table with one.
--
-- data_questions.own_rows: the question read a table with such a rule, so its numbers are about the rows of its person and say nothing to others. chat_id: the chat for which its session
--   worked, when that is another one: who reads that chat reads the answer.
--
-- data_people: what administrators keep of a person so that a column of a database can say whose a row is, such as the region: names of fields with their values. version: goes up
--   with each change.
--
-- data_person_accounts: the account that a person has in a database of their own, and its secret, encrypted with the key of the organisation. id: another one with each secret. When the
--   connection goes to another place or works in another way, its rows are deleted, so no secret goes to a place for which nobody entered it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id. What is kept of a
-- person goes when they leave the organisation, and all with the organisation.
-- Expand only: two new tables, two new columns with a default, and two more states.
alter table data_connections add column row_rules jsonb not null default '{"by": "everyone", "tables": []}'
  check (jsonb_typeof(row_rules) = 'object' and row_rules ->> 'by' in ('everyone', 'database', 'column', 'own_account') and jsonb_typeof(row_rules -> 'tables') = 'array');
alter table data_questions add column own_rows boolean not null default false, add column chat_id text check (char_length(chat_id) between 1 and 200);

alter table data_tables drop constraint data_tables_state_check;
alter table data_tables add constraint data_tables_state_check check (state in ('seen', 'not_chosen', 'look_at_view', 'lost_rule', 'own_rows', 'rows_not_set')) not valid;
alter table data_tables validate constraint data_tables_state_check;

create function data_tables_rows_guard() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if exists (
    select 1 from public.data_connections c where c.org_id = new.org_id and c.id = new.connection_id and c.row_rules ->> 'by' <> 'everyone'
      and not c.row_rules -> 'tables' @> jsonb_build_array(jsonb_build_object('schema', new.schema_name, 'name', new.name, 'sees', 'all'))
  ) then
    new.state := 'rows_not_set';
  end if;
  return new;
end
$$;
revoke all on function data_tables_rows_guard() from public;
create trigger data_tables_rows_guard before insert or update of state on data_tables for each row when (new.state = 'seen') execute function data_tables_rows_guard();

create table data_people (
  org_id uuid not null,
  user_id uuid not null,
  fields jsonb not null check (jsonb_typeof(fields) = 'object'),
  version integer not null default 1 check (version > 0),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null,
  primary key (org_id, user_id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index data_people_updated_by_idx on data_people (updated_by) where updated_by is not null;

create table data_person_accounts (
  org_id uuid not null,
  connection_id uuid not null,
  user_id uuid not null,
  id uuid not null,
  account text not null check (char_length(account) between 1 and 300),
  secret_encrypted bytea not null check (octet_length(secret_encrypted) <= 131072),
  set_at timestamptz not null,
  primary key (org_id, connection_id, user_id),
  unique (org_id, id),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index data_person_accounts_user_idx on data_person_accounts (org_id, user_id);

do $$
declare
  t text;
begin
  foreach t in array array['data_people', 'data_person_accounts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
