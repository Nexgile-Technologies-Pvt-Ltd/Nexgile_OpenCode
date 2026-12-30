-- 0173_budget_windows: budgets for an hour and for windows that roll, and what the calls of models at work may still use (BLD-10, #2209).
--
-- `budget_days` is enough for a day, a week and a month of the calendar. An hour, and "in any 24 hours", need to know when in the day something was
-- used: `budget_times` says it for each second, for each minute and for each hour, so that a look at seven days reads 168 hours, the minutes of the
-- hour in which it begins and the seconds of its first minute, however many calls there were. The trigger that counts the days counts them too, and
-- only in an area that has asked for it (`fine_from`).
--
-- It only adds. A program from before counts the days as ever, and the times too, because the trigger does it.

alter table budget_areas add column fine_from timestamptz; -- since when the times are counted. Null: no budget of the area needs them

create table budget_times (
  area_id text not null references areas (id),
  kind text not null check (kind in ('area', 'package', 'agent', 'person', 'key', 'called')),
  subject text not null,                           -- as in `budget_days`
  unit "char" not null check (unit in ('h', 'm', 's')), -- how long it is: an hour, a minute or a second
  at timestamptz not null,                         -- when it begins, by the hours of UTC
  part smallint not null,                          -- as in `budget_days`. The hours that are long over have one part alone
  usd numeric not null default 0,
  guessed_usd numeric not null default 0,
  tokens bigint not null default 0,
  runs int not null default 0,
  primary key (area_id, kind, subject, unit, at, part)
) with (fillfactor = 80);
create index budget_times_at_idx on budget_times (area_id, kind, unit, at);

-- The calls of models that are on their way, each with the most that it can use, for the budgets that are asked before each call.
create table budget_turns (
  area_id text not null,
  run_id text not null,
  call_key text not null,                          -- the key of the step in which the call is made: a call that begins again after a stop of the program has the same
  budgets text[] not null,                         -- `orders-hour person-id`: each budget that it asked, with whose it is
  most_usd numeric not null check (most_usd >= 0),
  most_tokens bigint not null check (most_tokens >= 0),
  at timestamptz not null,
  until timestamptz not null,                      -- after this moment nobody waits for it any more: its program is gone
  primary key (area_id, run_id, call_key),
  foreign key (area_id, run_id) references runs (area_id, id)
);

-- A step that waits before a call of a model until a budget has room again. Nothing is set aside for its run meanwhile.
create table budget_rests (
  area_id text not null,
  run_id text not null,
  step text not null,                              -- as in the record, with the key of the call: what is woken
  first_run text not null,                         -- the run at the top, whose row in `budget_runs` holds what is set aside
  budget text not null,
  subject text not null,
  said jsonb not null,                             -- what the budget held in that moment, for the sentence on the page of the run
  since timestamptz not null,
  until timestamptz not null,                      -- after this moment it is gone: it looks again by itself long before
  woken_at timestamptz,                            -- when it was told to ask again. It asks at once, or its program is gone and the next one gets its turn
  primary key (area_id, run_id, step),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index budget_rests_budget_idx on budget_rests (area_id, budget, subject, since);
create index budget_rests_first_idx on budget_rests (area_id, first_run);

-- "More for once" until a time that whoever gives it chooses. Null: until the end of the window
alter table budget_extras add column ends_at timestamptz;

grant select, insert, update, delete on budget_times, budget_turns, budget_rests to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['budget_times', 'budget_turns', 'budget_rests'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

-- The second, the minute and the hour of a moment.
create function budget_units(p_at timestamptz) returns table (unit "char", at timestamptz) language sql stable as $$
  select 'h'::"char", date_trunc('hour', p_at, 'UTC') union all select 'm', date_trunc('minute', p_at, 'UTC') union all select 's', date_trunc('second', p_at, 'UTC')
$$;

-- As in 0152, and it counts the times too. The call is over, so it does not count as one on its way any more.
create or replace function note_budget_use() returns trigger language plpgsql as $$
declare
  counted budget_areas;
  said constant jsonb := coalesce(new.details, '{}');
  tokens_in constant bigint := coalesce((said #>> '{usage,input}')::bigint, 0) + coalesce((said #>> '{usage,cacheRead}')::bigint, 0) + coalesce((said #>> '{usage,cacheWrite}')::bigint, 0);
  tokens_out constant bigint := coalesce((said #>> '{usage,output}')::bigint, 0);
  cost constant numeric := (said ->> 'costUsd')::numeric;
  guessed numeric := 0;
  above record;
  first text;
  own text;
  nearest text;
  whose record;
begin
  perform hold_budget_days(new.area_id, false);
  select * into counted from budget_areas where area_id = new.area_id;
  if not found then return null; end if;
  delete from budget_turns where area_id = new.area_id and run_id = new.run_id and starts_with(new.key, call_key || '/event/');
  if cost is null then guessed := (tokens_in * counted.dearest_in + tokens_out * counted.dearest_out) / 1000000; end if;
  if coalesce(cost, 0) = 0 and guessed = 0 and tokens_in + tokens_out = 0 then return null; end if;
  select * into above from runs_above(new.area_id, new.run_id);
  first := above.ids[cardinality(above.ids)];
  own := above.packages[1];
  if cardinality(above.ids) > 1 then
    -- all of them in one order, so that two runs side by side never wait for each other
    perform 1 from budget_runs where area_id = new.area_id and run_id = any (above.ids) order by run_id for update;
    select b.run_id into nearest from budget_runs b where b.area_id = new.area_id and b.run_id = any (above.ids) and b.package = own order by array_position(above.ids, b.run_id) limit 1;
  else
    nearest := first;
  end if;
  -- an agent is known by its name only in its own package
  update budget_runs b set used_usd = b.used_usd + coalesce(cost, guessed), used_tokens = b.used_tokens + tokens_in + tokens_out,
      agents = case when b.run_id = nearest and b.agents ? new.actor_id then jsonb_set(b.agents, array[new.actor_id], (b.agents -> new.actor_id) || jsonb_build_object(
        'usedUsd', coalesce((b.agents #>> array[new.actor_id, 'usedUsd'])::numeric, 0) + coalesce(cost, guessed), 'usedTokens', coalesce((b.agents #>> array[new.actor_id, 'usedTokens'])::bigint, 0) + tokens_in + tokens_out)) else b.agents end
    where b.area_id = new.area_id and b.run_id = any (above.ids);
  select b.person_id, b.access_key into whose from budget_runs b where b.area_id = new.area_id and b.run_id = first;
  if not found then select * into whose from payer_of_run(new.area_id, first); end if;
  insert into budget_days as d (area_id, kind, subject, day, part, usd, guessed_usd, tokens)
    select new.area_id, s.kind, s.subject, (new.at at time zone counted.time_zone)::date, budget_part(first), coalesce(cost, 0), guessed, tokens_in + tokens_out
      from (select * from budget_subjects(own, array[new.actor_id], whose.person_id, whose.access_key) union all select * from called_subject(own, array_remove(above.packages, own))) s order by s.kind, s.subject
    on conflict (area_id, kind, subject, day, part) do update set usd = d.usd + excluded.usd, guessed_usd = d.guessed_usd + excluded.guessed_usd, tokens = d.tokens + excluded.tokens;
  if counted.fine_from is not null then
    insert into budget_times as d (area_id, kind, subject, unit, at, part, usd, guessed_usd, tokens)
      select new.area_id, s.kind, s.subject, u.unit, u.at, budget_part(first), coalesce(cost, 0), guessed, tokens_in + tokens_out
        from (select * from budget_subjects(own, array[new.actor_id], whose.person_id, whose.access_key) union all select * from called_subject(own, array_remove(above.packages, own))) s cross join budget_units(new.at) u
        order by s.kind, s.subject, u.unit
      on conflict (area_id, kind, subject, unit, at, part) do update set usd = d.usd + excluded.usd, guessed_usd = d.guessed_usd + excluded.guessed_usd, tokens = d.tokens + excluded.tokens;
  end if;
  return null;
end
$$;

-- As in 0152, with the times.
create or replace function begin_budget_runs(p_area text, p_runs text[], p_at timestamptz) returns void language plpgsql as $$
begin
  perform hold_budget_days(p_area, false);
  with begun as (
    update budget_runs set begun_at = p_at, working = 1, waits_budget = null, waits_subject = null
      where area_id = p_area and run_id = any (p_runs) and begun_at is null returning *
  ), counts as (
    select s.kind, s.subject, budget_part(b.run_id) as part, c.time_zone, c.fine_from, count(*) as runs
      from begun b join budget_areas c on c.area_id = p_area cross join lateral budget_subjects_begun(b.package, array(select jsonb_object_keys(b.agents)), b.person_id, b.access_key, b.callers) s
      group by 1, 2, 3, 4, 5
  ), times as (
    insert into budget_times as d (area_id, kind, subject, unit, at, part, runs) select p_area, c.kind, c.subject, u.unit, u.at, c.part, c.runs from counts c cross join budget_units(p_at) u where c.fine_from is not null order by c.kind, c.subject, u.unit, c.part
      on conflict (area_id, kind, subject, unit, at, part) do update set runs = d.runs + excluded.runs
  )
  insert into budget_days as d (area_id, kind, subject, day, part, runs) select p_area, kind, subject, (p_at at time zone time_zone)::date, part, runs from counts order by 2, 3, 5
    on conflict (area_id, kind, subject, day, part) do update set runs = d.runs + excluded.runs;
end
$$;

-- Counts the times of an area from its record, from `p_from` on. Nobody counts meanwhile. The days stay as they are.
create function count_budget_times(p_area text, p_from timestamptz, p_in numeric, p_out numeric) returns void language plpgsql as $$
begin
  perform hold_budget_days(p_area, true);
  update budget_areas set fine_from = p_from where area_id = p_area;
  delete from budget_times where area_id = p_area;
  insert into budget_times (area_id, kind, subject, unit, at, part, usd, guessed_usd, tokens)
    with calls as (
      select e.run_id, e.actor_id as agent, date_trunc('second', e.at, 'UTC') as at, coalesce(sum((e.details ->> 'costUsd')::numeric), 0) as usd,
        coalesce(sum(t.tokens_in) filter (where e.details ->> 'costUsd' is null), 0) as guess_in, coalesce(sum(t.tokens_out) filter (where e.details ->> 'costUsd' is null), 0) as guess_out, sum(t.tokens_in + t.tokens_out) as tokens
      from run_events e cross join lateral (select
          coalesce((e.details #>> '{usage,input}')::bigint, 0) + coalesce((e.details #>> '{usage,cacheRead}')::bigint, 0) + coalesce((e.details #>> '{usage,cacheWrite}')::bigint, 0) as tokens_in,
          coalesce((e.details #>> '{usage,output}')::bigint, 0) as tokens_out) t
      where e.area_id = p_area and e.type = 'model.called' and e.at >= p_from group by 1, 2, 3
    ), whose as (
      select one.run_id, a.packages[1] as package, array_remove(a.packages, a.packages[1]) as callers, p.person_id, p.access_key from (select distinct run_id from calls) one
        cross join lateral runs_above(p_area, one.run_id) a cross join lateral payer_of_run(p_area, a.ids[cardinality(a.ids)]) p
    )
    select p_area, s.kind, s.subject, 's', c.at, 0, sum(c.usd), sum(c.guess_in * p_in + c.guess_out * p_out) / 1000000, sum(c.tokens)
      from calls c join whose w using (run_id) cross join lateral (select * from budget_subjects(w.package, array[c.agent], w.person_id, w.access_key) union all select * from called_subject(w.package, w.callers)) s
      group by 2, 3, 5;
  -- `ready` of the desk has counted the area before, so each run that began has its row here, or began before the area had budgets
  insert into budget_times as d (area_id, kind, subject, unit, at, part, runs)
    select p_area, s.kind, s.subject, 's', date_trunc('second', one.begun, 'UTC'), 0, count(*)
      from (
        select b.package, array(select jsonb_object_keys(b.agents)) as agents, b.person_id, b.access_key, b.callers, b.begun_at as begun from budget_runs b where b.area_id = p_area and b.begun_at >= p_from
        union all
        select r.package, coalesce(f.agents, '{}'), p.person_id, p.access_key, case when r.parent_run_id is null then '{}' else a.packages[2:] end, r.created_at
          from runs r left join runs o on o.area_id = r.area_id and o.id = r.parent_run_id left join starts t on t.area_id = r.area_id and t.run_id = r.id cross join lateral payer_of_run(p_area, r.id) p
            left join lateral (select array_agg(distinct substring(u from 7)) as agents from run_facts x cross join unnest(x.uses) u where x.area_id = r.area_id and x.run_id = r.id and starts_with(u, 'agent:')) f on true
            left join lateral runs_above(p_area, r.id) a on r.parent_run_id is not null
          where r.area_id = p_area and (r.parent_run_id is null or o.package <> r.package) and r.created_at >= p_from and (t.run_id is null or t.begun_at is not null)
            and not exists (select 1 from budget_runs b where b.area_id = r.area_id and b.run_id = r.id)
      ) one cross join lateral budget_subjects_begun(one.package, one.agents, one.person_id, one.access_key, one.callers) s
      group by 2, 3, 5
    on conflict (area_id, kind, subject, unit, at, part) do update set runs = d.runs + excluded.runs;
  insert into budget_times (area_id, kind, subject, unit, at, part, usd, guessed_usd, tokens, runs)
    select p_area, d.kind, d.subject, u.unit, u.at, 0, sum(d.usd), sum(d.guessed_usd), sum(d.tokens), sum(d.runs) from budget_times d cross join budget_units(d.at) u where d.area_id = p_area and u.unit <> 's' group by 2, 3, 4, 5;
end
$$;
