-- 0277_shown_names: two people with the same name can be told apart where a page, a file or a message to a colleague names one of them (#2215).
-- Many pages name a person by the name alone, such as who said yes to a payment. `shown_name(p)` is the name, and behind it the address when somebody
-- else has the same name, also somebody whose account is closed: old decisions still name them. It is looked up when it is read, so nothing has to be
-- written again when a second person comes, goes or gets another name. The name itself stays as the sign-in service says it.

-- A name as the eye reads it: without a difference between large and small letters, between one space and two, and between an "ä" in one sign and in two.
create or replace function read_name(name text) returns text language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(lower(case when getdatabaseencoding() = 'UTF8' then normalize(name, nfkc) else name end), '[[:space:]]+', ' ', 'g'))
$$;

-- Two accounts with one address are one person, such as after a move to another sign-in service. Left out are the made-up people of tries and the
-- visitors of an open agent: they are nobody's colleague. The index that finds the others comes with the next file.
create or replace function shown_name(p people) returns text language plpgsql stable set search_path = public, pg_temp as $$
declare
  called constant text := read_name(p.name);
begin
  if coalesce(p.name, '') <> '' and p.issuer not in ('nexgile', 'visitors') and exists (
    select 1 from people o
    where read_name(o.name) = called and o.issuer not in ('nexgile', 'visitors') and o.id <> p.id and lower(o.email) is distinct from lower(coalesce(p.email, 'id:' || p.id))
  ) then
    return p.name || ' (' || coalesce(p.email, right(p.id, 8)) || ')';
  end if;
  return p.name;
end
$$;
