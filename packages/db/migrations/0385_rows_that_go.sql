-- #1717: what an organisation or a project has is deleted in parts, because a statement has 15 seconds and the largest have more than goes in
-- one. The names of the tables come from the catalogue (apps/platform-api/src/privacy/in-parts.ts), so that a new table needs nothing here,
-- and only a function can put a name into a statement. Both run with the rights of whoever calls them, row-level security included.

-- Which of these tables have more than p_rows rows of the organisation, or of its project. Counts no further than that.
create function tables_with_more_rows(p_tables text[], p_org uuid, p_project uuid, p_rows integer) returns setof text
  language plpgsql stable security invoker set search_path = pg_catalog, public as $$
declare
  name text;
  found_rows integer;
begin
  foreach name in array p_tables loop
    -- what the caller may not delete goes with the last statement, through its foreign key
    if has_table_privilege(format('public.%I', name), 'SELECT') and has_table_privilege(format('public.%I', name), 'DELETE') then
      execute format('select count(*) from (select from public.%I where org_id = $1 %s limit $3) r', name, case when p_project is null then '' else 'and project_id = $2' end)
        into found_rows using p_org, p_project, p_rows + 1;
      if found_rows > p_rows then
        return next name;
      end if;
    end if;
  end loop;
end
$$;

-- Deletes up to p_rows rows of the organisation, or of its project, from one table and says how many went. The triggers of the tables run with
-- its search_path, and they name tables without a schema.
create function delete_rows_in_part(p_table text, p_org uuid, p_project uuid, p_rows integer) returns integer
  language plpgsql volatile security invoker set search_path = pg_catalog, public as $$
declare
  gone integer;
begin
  execute format('delete from public.%I where org_id = $1 and ctid = any(array(select ctid from public.%I where org_id = $1 %s limit $3))', p_table, p_table,
    case when p_project is null then '' else 'and project_id = $2' end) using p_org, p_project, p_rows;
  get diagnostics gone = row_count;
  return gone;
end
$$;

revoke all on function tables_with_more_rows(text[], uuid, uuid, integer) from public;
revoke all on function delete_rows_in_part(text, uuid, uuid, integer) from public;
grant execute on function tables_with_more_rows(text[], uuid, uuid, integer) to nexgile_app, nexgile_system;
grant execute on function delete_rows_in_part(text, uuid, uuid, integer) to nexgile_app, nexgile_system;
