-- 0251_usage_of_choices: what the runs with each of several connections cost (TOL-2, #2151). A line of the use says with which choices its runs worked.

-- `ledger=de supplier=south`: the choices of a run, by the names of the connections. Empty: there was nothing to choose. No name and no key has these signs.
-- In PL/pgSQL, as 0247_kept_plans says why: each call of a model asks it, and nearly every run had nothing to choose.
create function choices_text(p_connections jsonb) returns text language plpgsql immutable parallel safe as $$
begin
  if p_connections is null then return ''; end if;
  return (select coalesce(string_agg(name || '=' || (chosen ->> 'key'), ' ' order by name), '') from jsonb_each(p_connections) x (name, chosen));
end
$$;

alter table usage_lines add column choices text not null default '';
alter table usage_lines drop constraint usage_lines_once;
alter table usage_lines add constraint usage_lines_once unique (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre, callers, choices);

create or replace function count_usage(p_area text, p_run text, p_day date, p_agent text, p_connection text, p_model text,
  p_calls int, p_without_price int, p_in bigint, p_cached bigint, p_out bigint, p_thinking bigint, p_tools int, p_usd numeric) returns void language plpgsql as $$
declare
  r record;
  whose record;
  found_line bigint;
  month constant text := to_char(p_day, 'YYYY-MM');
  -- in the order of the five columns
  marks constant text[] := array[month, to_char(p_day, 'YYYY-MM-DD'), month || ' a ' || p_agent, month || ' m ' || p_connection || '/' || p_model, month || ' b ' || p_agent || ' ' || p_connection || '/' || p_model];
  known text[] := '{}';
  is_new boolean[] := array[false, false, false, false, false];
  called_by text := '';
begin
  select package, workflow, release_id, coalesce(cost_centre, '') as centre, parent_run_id, choices_text(connections) as chosen into r from runs where area_id = p_area and id = p_run;
  if not found then return; end if;
  if r.parent_run_id is not null then
    select coalesce(string_agg(one, ' ' order by one), '') into called_by from (select distinct unnest(a.packages) from runs_above(p_area, p_run) a) x (one) where one <> r.package;
  end if;
  select * into whose from usage_payer(p_area, p_run, (select by_person from usage_areas where area_id = p_area));
  if p_calls > 0 then
    -- whoever writes an event of a run holds its row, so two of its calls never count both as its first
    select seen into known from usage_runs where area_id = p_area and run_id = p_run;
    known := coalesce(known, '{}');
    is_new := array(select one.mark <> all (known) from unnest(marks) with ordinality one (mark, place) order by one.place);
    if true = any (is_new) then
      known := known || array(select one.mark from unnest(marks) one (mark) where one.mark <> all (known));
      insert into usage_runs as u (area_id, run_id, last_day, seen) values (p_area, p_run, p_day, known)
        on conflict (area_id, run_id) do update set last_day = greatest(u.last_day, excluded.last_day), seen = excluded.seen;
    end if;
  end if;
  loop
    select id into found_line from usage_lines where area_id = p_area and payer_kind = whose.kind and payer = whose.payer and package = r.package and workflow = r.workflow
      and release_id = r.release_id and agent = p_agent and connection = p_connection and model = p_model and cost_centre = r.centre and callers = called_by and choices = r.chosen;
    exit when found;
    insert into usage_lines (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre, callers, choices)
      values (p_area, whose.kind, whose.payer, r.package, r.workflow, r.release_id, p_agent, p_connection, p_model, r.centre, called_by, r.chosen)
      on conflict (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre, callers, choices) do nothing returning id into found_line;
    exit when found;
  end loop;
  insert into usage_days as d (area_id, day, line, part, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tokens_thinking, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs)
    values (p_area, p_day, found_line, budget_part(p_run), p_calls, p_without_price, p_in, p_cached, p_out, p_thinking, p_tools, p_usd, is_new[1]::int, is_new[2]::int, is_new[3]::int, is_new[4]::int, is_new[5]::int)
    on conflict (area_id, day, line, part) do update set calls = d.calls + excluded.calls, calls_without_price = d.calls_without_price + excluded.calls_without_price,
      tokens_in = d.tokens_in + excluded.tokens_in, tokens_cached = d.tokens_cached + excluded.tokens_cached, tokens_out = d.tokens_out + excluded.tokens_out,
      tokens_thinking = case when excluded.tokens_thinking is null then d.tokens_thinking else coalesce(d.tokens_thinking, 0) + excluded.tokens_thinking end, tools = d.tools + excluded.tools, usd = d.usd + excluded.usd,
      runs = d.runs + excluded.runs, day_runs = d.day_runs + excluded.day_runs, agent_runs = d.agent_runs + excluded.agent_runs, model_runs = d.model_runs + excluded.model_runs, both_runs = d.both_runs + excluded.both_runs;
end
$$;

create or replace function move_usage(p_area text, p_kind text, p_payer text, p_new_kind text, p_new_payer text) returns void language plpgsql as $$
declare
  one usage_lines;
  other bigint;
begin
  for one in select * from usage_lines where area_id = p_area and payer_kind = p_kind and (p_payer is null or payer = p_payer) order by id loop
    select id into other from usage_lines l where l.area_id = p_area and l.payer_kind = p_new_kind and l.payer = p_new_payer and l.package = one.package and l.workflow = one.workflow and l.release_id = one.release_id
      and l.agent = one.agent and l.connection = one.connection and l.model = one.model and l.cost_centre = one.cost_centre and l.callers = one.callers and l.choices = one.choices;
    if not found then
      update usage_lines set payer_kind = p_new_kind, payer = p_new_payer where area_id = p_area and id = one.id;
    else
      insert into usage_days as d (area_id, day, line, part, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tokens_thinking, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs)
        select area_id, day, other, part, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tokens_thinking, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs from usage_days where area_id = p_area and line = one.id
        on conflict (area_id, day, line, part) do update set calls = d.calls + excluded.calls, calls_without_price = d.calls_without_price + excluded.calls_without_price,
          tokens_in = d.tokens_in + excluded.tokens_in, tokens_cached = d.tokens_cached + excluded.tokens_cached, tokens_out = d.tokens_out + excluded.tokens_out,
          tokens_thinking = case when excluded.tokens_thinking is null then d.tokens_thinking else coalesce(d.tokens_thinking, 0) + excluded.tokens_thinking end, tools = d.tools + excluded.tools, usd = d.usd + excluded.usd,
          runs = d.runs + excluded.runs, day_runs = d.day_runs + excluded.day_runs, agent_runs = d.agent_runs + excluded.agent_runs, model_runs = d.model_runs + excluded.model_runs, both_runs = d.both_runs + excluded.both_runs;
      delete from usage_days where area_id = p_area and line = one.id;
      delete from usage_lines where area_id = p_area and id = one.id;
    end if;
  end loop;
end
$$;
