-- 0202_reports_of_use: reports of the use for any time, with speed, errors and talks (SEE-4, #2197). docs/agents/usage.md
--
-- What agents cost stands in `usage_days` for each day, so any days can be added up. How long runs worked, which failed and which asked a person
-- stands in `run_facts`, a row for each run that stays when its record is deleted. That row did not say for whom the run was, which is found by
-- walking up to the run at the top. So it is written down once, when the run is over.

alter table run_facts
  -- as in `usage_payer`, whatever the area says about naming people: whoever reads it has to ask `usage_areas`. Null: the run goes on, or it is from before
  add column payer_kind text check (payer_kind in ('person', 'key', 'gone', 'nobody')),
  add column payer text,
  add column begins_talk boolean;                  -- a conversation counts once, with its first run. Null: from before

alter table usage_areas
  -- The runs from before this moment are nobody's: until then the area named no person. Null: it names none now
  add column named_since timestamptz default '-infinity',
  -- Tokens for thinking are in the sums from here on. Null: from the first day on
  add column thinking_since timestamptz;
alter table usage_days add column tokens_thinking bigint check (tokens_thinking >= 0); -- of `tokens_out`, of the vendors that tell it

-- Of an area with runs from before: those that were made before this one do not say yet for whom they were. The program looks it up from the newest to
-- the oldest, beside its work, and then the row goes.
create table run_payers_left (
  area_id text primary key references areas (id),
  before_at timestamptz not null,
  before_id text not null
);
grant select, insert, update, delete on run_payers_left to nexgile_agents;
alter table run_payers_left enable row level security;
alter table run_payers_left force row level security;
create policy one_area on run_payers_left
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- They only read, so the helpers of a question over millions of runs may call them too.
alter function first_run_of(text, text) parallel safe;
alter function payer_of_run(text, text) parallel safe;
alter function usage_payer(text, text, boolean) parallel safe;

-- For the reports over millions of runs. PostgreSQL lets its helpers add up what they have read only where a question has no other question in it, and a
-- function is none for it. The names of one kind in what a run has used, such as its agents, each behind the sign U+001D.
create function names_in_uses(p_uses text[], p_kind text) returns text language plpgsql immutable parallel safe as $$
declare
  one text;
  names text := '';
begin
  foreach one in array p_uses loop
    if one ^@ p_kind then names := names || U&'\001D' || substr(one, length(p_kind) + 1); end if;
  end loop;
  return names;
end
$$;
-- For whom a run is that goes on, as text: the kind, the sign U+001F and the number.
create function payer_now(p_area text, p_run text) returns text language plpgsql stable parallel safe as $$
begin
  return (select kind || U&'\001F' || payer from usage_payer(p_area, p_run, true));
end
$$;

-- A conversation has one case, and each of its answers is a run of it.
create function begins_talk(p_area text, p_run text, p_case text, p_workflow text, p_at timestamptz) returns boolean language sql stable as $$
  select p_workflow ^@ 'chat:' and not exists (select 1 from runs r where r.area_id = p_area and r.case_id = p_case and r.workflow ^@ 'chat:' and (r.created_at, r.id) < (p_at, p_run))
$$;

create function note_run_payer() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.begins_talk := begins_talk(new.area_id, new.run_id, new.case_id, new.workflow, new.at);
    -- a run that is counted later than it was made
    if new.cost_centre is null then select cost_centre into new.cost_centre from runs where area_id = new.area_id and id = new.run_id; end if;
  end if;
  if new.payer_kind is null and new.state in ('done', 'failed', 'canceled', 'overdue') then
    select kind, payer into new.payer_kind, new.payer from usage_payer(new.area_id, new.run_id, true);
  end if;
  return new;
end
$$;
create trigger run_facts_payer_new before insert on run_facts for each row execute function note_run_payer();
create trigger run_facts_payer before update of state on run_facts for each row
  when (new.payer_kind is null and new.state in ('done', 'failed', 'canceled', 'overdue')) execute function note_run_payer();

-- What a run from before does not say yet. Hold its row before. Doing it again changes nothing.
create function count_payer(p_area text, p_run text) returns void language sql as $$
  update run_facts f set begins_talk = coalesce(f.begins_talk, begins_talk(f.area_id, f.run_id, f.case_id, f.workflow, f.at)),
      payer_kind = coalesce(f.payer_kind, p.kind), payer = coalesce(f.payer, p.payer)
    from (select f.state in ('done', 'failed', 'canceled', 'overdue') as is_over from run_facts f where f.area_id = p_area and f.run_id = p_run) x
      left join lateral usage_payer(p_area, p_run, true) p on x.is_over
    where f.area_id = p_area and f.run_id = p_run and (f.begins_talk is null or (f.payer_kind is null and x.is_over))
$$;

-- Somebody has left: their runs are those of a number, as their use is since `forget_usage_person`. It is not done there because this can be many rows,
-- and everybody who writes a call would wait. How many people are done with this call: 0 or 1.
alter table usage_gone add column runs_too boolean not null default false; -- their runs have the number too
create function forget_run_payer(p_area text) returns int language plpgsql as $$
declare
  one usage_gone;
begin
  select * into one from usage_gone where area_id = p_area and not runs_too order by number limit 1 for update skip locked;
  if not found then return 0; end if;
  update run_facts set payer_kind = 'gone', payer = one.number::text where area_id = p_area and payer_kind = 'person' and payer = one.person_id;
  update usage_gone set runs_too = true where area_id = p_area and person_id = one.person_id;
  return 1;
end
$$;

-- As in 0125. Whoever names people again names them from now on: who it was before is not told, although the runs know it.
create or replace function set_usage_rules(p_area text, p_by_person boolean, p_centres jsonb) returns void language plpgsql as $$
begin
  if exists (select 1 from usage_areas where area_id = p_area and by_person = p_by_person and centres = p_centres) then return; end if;
  perform hold_usage(p_area, true);
  update usage_areas set by_person = p_by_person, centres = p_centres,
      named_since = case when not p_by_person then null when by_person then named_since else clock_timestamp() end
    where area_id = p_area;
  if not p_by_person then
    perform move_usage(p_area, 'person', null, 'people', '');
    perform move_usage(p_area, 'gone', null, 'people', '');
  end if;
end
$$;

-- As in 0125, with the tokens for thinking, and since 0152 with who called.
drop function usage_of_event(run_events);
create function usage_of_event(e run_events, out agent text, out connection text, out model text, out calls int, out without_price int, out tokens_in bigint, out tokens_cached bigint, out tokens_out bigint, out tokens_thinking bigint, out tools int, out usd numeric)
language plpgsql stable as $$
begin
  agent := case when e.actor_kind = 'agent' then coalesce(e.actor_id, '') else '' end;
  if e.type = 'model.called' then
    connection := coalesce(e.details #>> '{model,connection}', ''); model := coalesce(e.details #>> '{model,model}', '');
    calls := 1; tools := 0;
    tokens_cached := coalesce((e.details #>> '{usage,cacheRead}')::bigint, 0);
    tokens_in := coalesce((e.details #>> '{usage,input}')::bigint, 0) + tokens_cached + coalesce((e.details #>> '{usage,cacheWrite}')::bigint, 0);
    tokens_out := coalesce((e.details #>> '{usage,output}')::bigint, 0);
    tokens_thinking := (e.details #>> '{measured,thinking}')::bigint;
    usd := coalesce((e.details ->> 'costUsd')::numeric, 0);
    -- a call that never came to an answer has no tokens, and no price is missing
    without_price := (e.details ->> 'costUsd' is null and e.details #>> '{usage,output}' is not null)::int;
  else
    if agent <> '' then
      select b.details #>> '{model,connection}', b.details #>> '{model,model}' into connection, model from run_events b
        where b.area_id = e.area_id and b.run_id = e.run_id and b.number < e.number and b.number >= e.number - 1000 and b.type = 'model.called' and b.actor_id = e.actor_id order by b.number desc limit 1;
    end if;
    connection := coalesce(connection, ''); model := coalesce(model, '');
    calls := 0; without_price := 0; tokens_in := 0; tokens_cached := 0; tokens_out := 0; tools := 1; usd := 0;
  end if;
end
$$;

drop function count_usage(text, text, date, text, text, text, int, int, bigint, bigint, bigint, int, numeric);
create function count_usage(p_area text, p_run text, p_day date, p_agent text, p_connection text, p_model text,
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
  select package, workflow, release_id, coalesce(cost_centre, '') as centre, parent_run_id into r from runs where area_id = p_area and id = p_run;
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
      and release_id = r.release_id and agent = p_agent and connection = p_connection and model = p_model and cost_centre = r.centre and callers = called_by;
    exit when found;
    insert into usage_lines (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre, callers)
      values (p_area, whose.kind, whose.payer, r.package, r.workflow, r.release_id, p_agent, p_connection, p_model, r.centre, called_by)
      on conflict (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre, callers) do nothing returning id into found_line;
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

create or replace function note_usage() returns trigger language plpgsql as $$
declare
  counted usage_areas;
  use record;
begin
  perform hold_usage(new.area_id, false);
  select * into counted from usage_areas where area_id = new.area_id;
  -- what is from before is counted later, with everything else from that time
  if not found or new.at < counted.left_before then return null; end if;
  select * into use from usage_of_event(new);
  perform count_usage(new.area_id, new.run_id, (new.at at time zone counted.time_zone)::date, use.agent, use.connection, use.model,
    use.calls, use.without_price, use.tokens_in, use.tokens_cached, use.tokens_out, use.tokens_thinking, use.tools, use.usd);
  return null;
end
$$;

create or replace function count_old_usage(p_area text, p_from timestamptz, p_most int) returns boolean language plpgsql as $$
declare
  counted usage_areas;
  since timestamptz;
  one record;
begin
  perform hold_usage(p_area, true);
  select * into counted from usage_areas where area_id = p_area;
  if not found or counted.left_before is null then return false; end if;
  select min(at) into since from (select e.at from run_events e where e.area_id = p_area and e.type in ('model.called', 'action.asked', 'code.asked') and e.at >= p_from and e.at < counted.left_before order by e.at desc limit p_most) newest;
  if since is null then
    update usage_areas set left_before = null where area_id = p_area;
    return false;
  end if;
  for one in
    select e.run_id, (e.at at time zone counted.time_zone)::date as day, u.agent, u.connection, u.model, sum(u.calls)::int as calls, sum(u.without_price)::int as without_price,
        sum(u.tokens_in)::bigint as tokens_in, sum(u.tokens_cached)::bigint as tokens_cached, sum(u.tokens_out)::bigint as tokens_out, sum(u.tokens_thinking)::bigint as tokens_thinking, sum(u.tools)::int as tools, sum(u.usd) as usd
      from run_events e cross join lateral usage_of_event(e) u
      where e.area_id = p_area and e.type in ('model.called', 'action.asked', 'code.asked') and e.at >= since and e.at < counted.left_before
      group by 1, 2, 3, 4, 5 order by 1, 2, 3, 4, 5
  loop
    perform count_usage(p_area, one.run_id, one.day, one.agent, one.connection, one.model, one.calls, one.without_price, one.tokens_in, one.tokens_cached, one.tokens_out, one.tokens_thinking, one.tools, one.usd);
  end loop;
  update usage_areas set left_before = since where area_id = p_area;
  return true;
end
$$;

create or replace function move_usage(p_area text, p_kind text, p_payer text, p_new_kind text, p_new_payer text) returns void language plpgsql as $$
declare
  one usage_lines;
  other bigint;
begin
  for one in select * from usage_lines where area_id = p_area and payer_kind = p_kind and (p_payer is null or payer = p_payer) order by id loop
    select id into other from usage_lines l where l.area_id = p_area and l.payer_kind = p_new_kind and l.payer = p_new_payer and l.package = one.package and l.workflow = one.workflow and l.release_id = one.release_id
      and l.agent = one.agent and l.connection = one.connection and l.model = one.model and l.cost_centre = one.cost_centre and l.callers = one.callers;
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

select set_config('agent_runtime.area_id', '*', true);
update usage_areas set named_since = null where not by_person;
update usage_areas a set thinking_since = clock_timestamp() where exists (select 1 from usage_days d where d.area_id = a.area_id);
-- The triggers hold back whoever writes a run until this is there. So each run says for whom it was, or it is looked up later.
insert into run_payers_left (area_id, before_at, before_id) select id, 'infinity', '' from areas a where exists (select 1 from run_facts where area_id = a.id);
