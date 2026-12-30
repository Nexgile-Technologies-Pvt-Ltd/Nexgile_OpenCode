-- 0178_unit_limits: limits of the units in Studio over several Runtimes (BLD-10, #2209). docs/agents/units.md#limits-over-several-runtimes
--
-- Studio gives each Runtime a share of such a limit, and the Runtime goes by it alone, also while its line to Studio is cut. Every program of the
-- Runtime reads the shares here, in the transaction that asks whether a call may go. They go with the connection, as the rules do.
--
-- Such a limit has its own time zone, so its days are counted by the hours of UTC and not in `budget_days`. A month needs the hours of 32 days.
--
-- It only adds. A program from before does not know the shares, and asks Studio for none.

alter table studio_link
  add column shares jsonb not null default '{}', -- by the id of the limit: `number`, `share`, `most`, `elsewhere` and `runtimes`, as Studio said last
  add column shares_wanted jsonb not null default '{}'; -- by the id of the limit: `since` when somebody waits for a larger share than the one with this `number`

select set_config('agent_runtime.area_id', '*', true);
-- Since when the times are there: the older ones are deleted, and 0173 did not say so here.
update budget_areas set fine_from = greatest(fine_from, now() - interval '8 days') where fine_from is not null;

-- As in 0173, and it goes farther back: from `p_long` on to the hour, or with `p_minutes` to the minute, and from `p_from` on to the second. A month
-- in a time zone whose hours begin in the middle of an hour of UTC needs the minutes of its first one.
create function count_budget_times(p_area text, p_from timestamptz, p_in numeric, p_out numeric, p_long timestamptz, p_minutes boolean) returns void language plpgsql as $$
declare
  -- so that no hour is counted in two ways
  fine constant timestamptz := date_trunc('hour', p_from, 'UTC');
  since constant timestamptz := least(date_trunc('hour', p_long, 'UTC'), fine);
  coarse constant text := case when p_minutes then 'minute' else 'hour' end;
begin
  perform hold_budget_days(p_area, true);
  update budget_areas set fine_from = since where area_id = p_area;
  delete from budget_times where area_id = p_area;
  insert into budget_times (area_id, kind, subject, unit, at, part, usd, guessed_usd, tokens)
    with calls as (
      select e.run_id, e.actor_id as agent, date_trunc(case when e.at >= fine then 'second' else coarse end, e.at, 'UTC') as at, coalesce(sum((e.details ->> 'costUsd')::numeric), 0) as usd,
        coalesce(sum(t.tokens_in) filter (where e.details ->> 'costUsd' is null), 0) as guess_in, coalesce(sum(t.tokens_out) filter (where e.details ->> 'costUsd' is null), 0) as guess_out, sum(t.tokens_in + t.tokens_out) as tokens
      from run_events e cross join lateral (select
          coalesce((e.details #>> '{usage,input}')::bigint, 0) + coalesce((e.details #>> '{usage,cacheRead}')::bigint, 0) + coalesce((e.details #>> '{usage,cacheWrite}')::bigint, 0) as tokens_in,
          coalesce((e.details #>> '{usage,output}')::bigint, 0) as tokens_out) t
      where e.area_id = p_area and e.type = 'model.called' and e.at >= since group by 1, 2, 3
    ), whose as (
      select one.run_id, a.packages[1] as package, array_remove(a.packages, a.packages[1]) as callers, p.person_id, p.access_key from (select distinct run_id from calls) one
        cross join lateral runs_above(p_area, one.run_id) a cross join lateral payer_of_run(p_area, a.ids[cardinality(a.ids)]) p
    )
    select p_area, s.kind, s.subject, case when c.at >= fine then 's' else left(coarse, 1) end::"char", c.at, 0, sum(c.usd), sum(c.guess_in * p_in + c.guess_out * p_out) / 1000000, sum(c.tokens)
      from calls c join whose w using (run_id) cross join lateral (select * from budget_subjects(w.package, array[c.agent], w.person_id, w.access_key) union all select * from called_subject(w.package, w.callers)) s
      group by 2, 3, 4, 5;
  -- `ready` of the desk has counted the area before, so each run that began has its row here, or began before the area had budgets
  insert into budget_times as d (area_id, kind, subject, unit, at, part, runs)
    select p_area, s.kind, s.subject, case when one.begun >= fine then 's' else left(coarse, 1) end::"char", date_trunc(case when one.begun >= fine then 'second' else coarse end, one.begun, 'UTC'), 0, count(*)
      from (
        select b.package, array(select jsonb_object_keys(b.agents)) as agents, b.person_id, b.access_key, b.callers, b.begun_at as begun from budget_runs b where b.area_id = p_area and b.begun_at >= since
        union all
        select r.package, coalesce(f.agents, '{}'), p.person_id, p.access_key, case when r.parent_run_id is null then '{}' else a.packages[2:] end, r.created_at
          from runs r left join runs o on o.area_id = r.area_id and o.id = r.parent_run_id left join starts t on t.area_id = r.area_id and t.run_id = r.id cross join lateral payer_of_run(p_area, r.id) p
            left join lateral (select array_agg(distinct substring(u from 7)) as agents from run_facts x cross join unnest(x.uses) u where x.area_id = r.area_id and x.run_id = r.id and starts_with(u, 'agent:')) f on true
            left join lateral runs_above(p_area, r.id) a on r.parent_run_id is not null
          where r.area_id = p_area and (r.parent_run_id is null or o.package <> r.package) and r.created_at >= since and (t.run_id is null or t.begun_at is not null)
            and not exists (select 1 from budget_runs b where b.area_id = r.area_id and b.run_id = r.id)
      ) one cross join lateral budget_subjects_begun(one.package, one.agents, one.person_id, one.access_key, one.callers) s
      group by 2, 3, 4, 5
    on conflict (area_id, kind, subject, unit, at, part) do update set runs = d.runs + excluded.runs;
  insert into budget_times (area_id, kind, subject, unit, at, part, usd, guessed_usd, tokens, runs)
    select p_area, d.kind, d.subject, u.unit, u.at, 0, sum(d.usd), sum(d.guessed_usd), sum(d.tokens), sum(d.runs) from budget_times d cross join budget_units(d.at) u
      where d.area_id = p_area and case d.unit when 's' then u.unit <> 's' when 'm' then u.unit = 'h' else false end group by 2, 3, 4, 5;
end
$$;
