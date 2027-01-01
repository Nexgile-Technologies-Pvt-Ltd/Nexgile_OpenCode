-- SRC-7 (#910): the first large group of a company is stored in seconds, whenever PostgreSQL has counted the tables of readers.
--
-- count_knowledge_principals(), count_knowledge_principal_members(): count the table as it is in the transaction that calls it. PostgreSQL counts a table by
--   itself about once a minute, and does not see what a transaction has not committed. When it did so in the middle of the first large group, it held the
--   table to be empty, and for an empty table every index looks as good as the other: each of 50,000 members was then looked for among all 50,000 people of
--   the organisation. The statement took minutes, was stopped, and the next attempt met the same count. Nobody else counts the table until the transaction
--   ends. When somebody does it at this moment, the transaction waits for them, five seconds at most, and goes on without.
--
-- security definer: only the owner of a table may count it. They take nothing, read nothing out and change no row.
-- Expand only: two functions.
create function count_knowledge_principals() returns void
language plpgsql volatile security definer set search_path = pg_catalog, public set lock_timeout = '5s' as $$
begin
  analyze public.knowledge_principals (org_id, id, source_id, external_id);
exception when lock_not_available then
  null;
end
$$;

create function count_knowledge_principal_members() returns void
language plpgsql volatile security definer set search_path = pg_catalog, public set lock_timeout = '5s' as $$
begin
  analyze public.knowledge_principal_members;
exception when lock_not_available then
  null;
end
$$;
