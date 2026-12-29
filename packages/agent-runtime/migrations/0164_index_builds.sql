-- How far the indexes for the search by meaning are (#2103). PostgreSQL tells the program nothing about the work of another login. So the owner of
-- the tables, who builds the indexes, tells it in this one function, and nothing else.
create function search_index_builds() returns table (name text, phase text, done bigint, total bigint, begun_at timestamptz)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select c.relname::text, p.phase, p.blocks_done, p.blocks_total, a.query_start
  from pg_stat_progress_create_index p
    join pg_class c on c.oid = p.index_relid
    join pg_stat_activity a on a.pid = p.pid
  where p.datname = current_database() and p.relid in (to_regclass('public.search_vectors'), to_regclass('public.agent_memory_search'))
$$;
revoke all on function search_index_builds() from public;
grant execute on function search_index_builds() to nexgile_agents;
