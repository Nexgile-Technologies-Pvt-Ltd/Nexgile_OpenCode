-- 0279_whose_address: an address goes to somebody else (#2215). People leave, and a new colleague gets the address of one of them; the sign-in service
-- knows the two by their numbers, and so does the Runtime, but an email knows the address alone.
--
-- `email_since`: since when somebody has the address that the sign-in service says. Null: since before this column, so at the latest since they were here first.
alter table people add column email_since timestamptz;

-- Since when somebody else of the same sign-in service has the address of this person, when this person was neither here nor got it since then. Null: it is still theirs. When
-- both were here since, it is a mailbox that two accounts share. Made-up people of tries and the visitors of an open agent take an address from nobody.
create or replace function address_taken_at(p people) returns timestamptz language sql stable set search_path = public, pg_temp as $$
  select min(coalesce(o.email_since, o.created_at)) from people o
  where lower(o.email) = lower(p.email) and o.issuer = p.issuer and o.id <> p.id and o.issuer not in ('nexgile', 'visitors') and coalesce(o.email_since, o.created_at) > greatest(p.last_seen_at, p.email_since)
$$;

-- The address at which this person is reached today.
create or replace function address_of(p people) returns text language sql stable set search_path = public, pg_temp as $$
  select case when p.email is not null and address_taken_at(p) is null then p.email end
$$;

-- Two accounts of one sign-in service are two people, also with one name and one address: behind it stands the day on which each was here first. They are one
-- person only where the directory of the company says so, because Microsoft Entra gives everybody another number for each application. As before, two accounts
-- of two sign-in services with one address are one person.
create or replace function shown_name(p people) returns text language plpgsql stable set search_path = public, pg_temp as $$
declare
  called constant text := read_name(p.name);
  same_address boolean;
begin
  if coalesce(p.name, '') = '' or p.issuer in ('nexgile', 'visitors') then
    return p.name;
  end if;
  select bool_or(lower(o.email) is not distinct from lower(p.email) and p.email is not null) into same_address from people o
  where read_name(o.name) = called and o.issuer not in ('nexgile', 'visitors') and o.id <> p.id
    and (lower(o.email) is distinct from lower(coalesce(p.email, 'id:' || p.id)) or (o.issuer = p.issuer and (o.directory_id is null) = (p.directory_id is null) and (o.directory_id is null or o.directory_id <> p.directory_id)));
  if same_address is null then
    return p.name;
  end if;
  return p.name || ' (' || coalesce(p.email, right(p.id, 8)) || case when same_address then to_char(p.created_at at time zone 'UTC', ', YYYY-MM-DD') else '' end || ')';
end
$$;
