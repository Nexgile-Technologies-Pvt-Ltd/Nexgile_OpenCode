-- 0293_numbers_of_actions_second_wall: two things that 0286 left out (#2215).
-- The number of an order belongs to the case of its run. Whoever may not see the class of that case does not see the number either (0257, GRD-3). Every question joins the run
-- already, and this is the second wall, as for everything else that is made out of a case.
create policy who_sees_it on action_numbers as restrictive for select
  using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));

-- A trigger calls these two for each number of each action. PostgreSQL plans a function in SQL anew each time that it is called from outside, and keeps the plan of one in PL/pgSQL:
-- 4 in place of 40 millionths of a second for a number. They say the same as before, so the index of people by their names stays as it is.
create or replace function read_name(name text) returns text language plpgsql immutable set search_path = public, pg_temp as $$
begin
  return btrim(regexp_replace(lower(case when getdatabaseencoding() = 'UTF8' then normalize(name, nfkc) else name end), '[[:space:]]+', ' ', 'g'));
end
$$;

create or replace function number_to_find(p_text text) returns text language plpgsql stable parallel safe set search_path = public, pg_temp as $$
declare
  t constant text := read_name(case when getdatabaseencoding() = 'UTF8' then regexp_replace(p_text, '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]', '', 'g') else p_text end);
begin
  return case when t ~ '^#?[0-9]+$' then coalesce(nullif(ltrim(t, '#0'), ''), '0') else t end;
end
$$;
