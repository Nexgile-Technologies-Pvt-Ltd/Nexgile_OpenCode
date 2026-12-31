-- 0247_kept_plans: small functions that the triggers call for each run, each call of a model and each use of a tool (END-4, #2214). PostgreSQL before version 18 reads and
-- plans a function in the language SQL anew each time a statement calls it, unless it can write it into the statement: 0.5 to 0.8 ms each under load, and up to ten of them
-- for one run. In PL/pgSQL each connection keeps their plans. They answer what they answered before.
create or replace function first_run_of(p_area text, p_run text) returns text language plpgsql stable parallel safe as $$
declare
  one text := p_run;
  above text;
begin
  loop
    select parent_run_id into above from runs where area_id = p_area and id = one;
    if not found then return null; end if;
    exit when above is null;
    one := above;
  end loop;
  return one;
end
$$;

create or replace function runs_above(p_area text, p_run text, out ids text[], out packages text[]) language plpgsql stable as $$
declare
  above text;
begin
  -- nearly every run was begun by no other one
  select array[id], array[package], parent_run_id into ids, packages, above from runs where area_id = p_area and id = p_run;
  if above is null then return; end if;
  with recursive up as (
    select id, package, parent_run_id, 1 as level from runs where area_id = p_area and id = p_run
    union all select r.id, r.package, r.parent_run_id, up.level + 1 from up join runs r on r.area_id = p_area and r.id = up.parent_run_id
  )
  select array_agg(id order by level), array_agg(package order by level) into ids, packages from up;
end
$$;

create or replace function payer_of_run(p_area text, p_run text, out person_id text, out access_key text) language plpgsql stable parallel safe as $$
begin
  select coalesce(s.for_person, case when r.started_by_kind = 'person' then r.started_by end), k.id into person_id, access_key
    from runs r left join starts s on s.area_id = r.area_id and s.run_id = r.id
      left join access_keys k on k.area_id = r.area_id and k.id = coalesce(s.access_key, case when r.started_by_kind = 'api' then r.started_by end)
    where r.area_id = p_area and r.id = p_run;
end
$$;

create or replace function budget_subjects_begun(p_package text, p_agents text[], p_person text, p_key text, p_callers text[]) returns table (kind text, subject text) language plpgsql immutable as $$
begin
  return query
    select s.kind, s.subject from budget_subjects(p_package, p_agents, p_person, p_key) s where cardinality(p_callers) = 0 or s.kind in ('package', 'agent')
    union all select c.kind, c.subject from called_subject(p_package, p_callers) c;
end
$$;

create or replace function waited_for_people(p_area text, p_run text, p_until timestamptz) returns bigint language plpgsql stable as $$
begin
  return (select coalesce(sum(ms_since(lower(span), upper(span))), 0)::bigint from unnest((
    select range_agg(tstzrange(since, ended)) from (
      select created_at, coalesce(ended_at, p_until) from approvals where area_id = p_area and run_id = p_run
      union all select created_at, coalesce(ended_at, p_until) from questions where area_id = p_area and run_id = p_run
    ) asked (since, ended) where ended > since
  )) as spans (span));
end
$$;

create or replace function begins_talk(p_area text, p_run text, p_case text, p_workflow text, p_at timestamptz) returns boolean language plpgsql stable as $$
begin
  return p_workflow ^@ 'chat:' and not exists (select 1 from runs r where r.area_id = p_area and r.case_id = p_case and r.workflow ^@ 'chat:' and (r.created_at, r.id) < (p_at, p_run));
end
$$;

create or replace function first_shown_ms(p_area text, p_run text) returns bigint language plpgsql stable as $$
begin
  return (select ms_since(said_at, first_shown_at) from conversation_turns where area_id = p_area and run_id = p_run and first_shown_at is not null);
end
$$;
