-- SRC-7 (#910): what each kind of permission of a document system does here
-- (apps/platform-api/src/knowledge/connectors/reader-rules.ts, docs/specs/knowledge-sources.md).
--
-- knowledge_principals.kind `everyone`: whoever sees the place a file is copied to: what the source opens without an account.
-- A layer with it lets every reader in.
--
-- knowledge_principals.members_problem: why the people of a group are not known: `unread` (we may not ask), `group_too_large`
-- (more than 50,000) or `unknown_kind` (it holds a kind of member that has no rule). With one of the last two, every file
-- that names the group is closed. Null: they are known.
--
-- Expand only: a nullable column, and the two functions of 0269 take and give what they did.
alter table knowledge_principals add column members_problem text check (members_problem ~ '^[a-z][a-z0-9_]{0,39}$');

-- As 0269 made it, with `everyone` beside what is the reader's own.
create or replace function knowledge_readable() returns setof uuid
language sql stable security definer rows 100 set search_path = pg_catalog, public as $$
  with recursive reader as (
    select u.id, case when u.email_verified then u.primary_email end as address, nullif(current_setting('app.org_id', true), '')::uuid as org_id
    from public.users u
    where u.id = nullif(nullif(current_setting('app.file_reader', true), ''), 'platform')::uuid and u.deleted_at is null and u.disabled_at is null
  ),
  mine (org_id, id) as (
    (
      select p.org_id, p.id from reader r join public.knowledge_principals p on p.org_id = r.org_id and p.address = r.address
      union
      select p.org_id, p.id from reader r join public.knowledge_principals p on p.org_id = r.org_id and p.sign_in = r.address
      union
      select p.org_id, p.id from reader r join public.knowledge_principals p on p.org_id = r.org_id and p.user_id = r.id
      union
      select p.org_id, p.id from reader r join public.knowledge_principals p on p.org_id = r.org_id and p.kind = 'everyone'
    )
    union
    select g.org_id, g.group_id from mine m join public.knowledge_principal_members g on g.org_id = m.org_id and g.member_id = m.id
  )
  select l.list_id
  from mine m
  join public.knowledge_list_readers l on l.org_id = m.org_id and l.principal_id = m.id
  group by l.org_id, l.list_id
  having count(distinct l.layer) = (select r.layers from public.knowledge_reader_lists r where r.org_id = l.org_id and r.id = l.list_id)
$$;

-- As 0269 made it, with `everyone`. A person is found by one equality at a time, so a group of 50,000 is not compared with everybody.
create or replace function knowledge_list_people(p_list_id uuid) returns integer
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive org (id) as (select nullif(current_setting('app.org_id', true), '')::uuid),
  inside (layer, id) as (
    select l.layer, l.principal_id from org join public.knowledge_list_readers l on l.org_id = org.id and l.list_id = p_list_id
    union
    select i.layer, g.member_id from org, inside i join public.knowledge_principal_members g on g.group_id = i.id where g.org_id = org.id
  ),
  named as (
    select i.layer, p.kind, p.address, p.sign_in, p.user_id from org, inside i join public.knowledge_principals p on p.id = i.id where p.org_id = org.id
  ),
  member as (
    select u.id, case when u.email_verified then u.primary_email end as address
    from org join public.memberships ms on ms.org_id = org.id join public.users u on u.id = ms.user_id and u.deleted_at is null and u.disabled_at is null
  ),
  reader as (
    select m.id, n.layer from member m join named n on n.address = m.address
    union
    select m.id, n.layer from member m join named n on n.sign_in = m.address
    union
    select m.id, n.layer from member m join named n on n.user_id = m.id
    union
    select m.id, n.layer from member m cross join named n where n.kind = 'everyone'
  ),
  whole as (select r.id from reader r group by r.id having count(*) = (select l.layers from org join public.knowledge_reader_lists l on l.org_id = org.id and l.id = p_list_id))
  select count(*)::integer from whole
$$;
