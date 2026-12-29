-- 0138_other_packages: runs that use flows and agents of other packages (FLW-5, #2066). docs/agents/other-packages.md
--
-- Which releases of the other packages a run uses is chosen when it begins, and never again: every run that one of its steps starts, however deep,
-- keeps to them, also when another release becomes active in the middle.

create table run_releases (
  area_id text not null,
  run_id text not null,                            -- the run above all others. Those below it have no lines of their own
  package text not null,
  range text not null,                             -- as the package that calls writes it: ^3.2
  release_id text,                                 -- null: there was none, and a step that needs it fails and says `problem`
  problem text,
  primary key (area_id, run_id, package, range),
  foreign key (area_id, run_id) references runs (area_id, id),
  foreign key (area_id, release_id) references releases (area_id, id),
  check ((release_id is null) = (problem is not null))
);
create index run_releases_release_idx on run_releases (area_id, release_id) where release_id is not null;

-- What the active releases use of other packages now. Written anew whenever a release is activated, retired or loses its key, in the same transaction:
-- so whoever changes a release sees who uses it, and a release that others use counts as one in use although its own package takes another one.
create table package_uses (
  area_id text not null references areas (id),
  package text not null,                           -- the one that uses, by its active release
  used text not null,
  range text not null,
  release_id text,                                 -- null: the area has none that fits
  primary key (area_id, package, used, range),
  foreign key (area_id, release_id) references releases (area_id, id)
);
create index package_uses_release_idx on package_uses (area_id, release_id) where release_id is not null;

grant select, insert on run_releases to nexgile_agents;
grant select, insert, delete on package_uses to nexgile_agents;

alter table run_releases enable row level security;
alter table run_releases force row level security;
create policy one_area on run_releases
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

alter table package_uses enable row level security;
alter table package_uses force row level security;
create policy one_area on package_uses
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- An agent of another package answers in a run of its own. The agents of the run above that ask it, the nearest first: a stop of one of them holds it.
-- `parent_step`: the key of the step, or of the call of an agent, that has started this run. Null for the runs of before.
alter table runs add column asked_by jsonb check (jsonb_typeof(asked_by) = 'array'), add column parent_step text;

-- When a release was active the last time. Whoever is written for an older one than the active one gets the one of these that was active last.
-- A trigger, so that a program of before that still works beside this one writes it too.
alter table releases add column last_active_at timestamptz;
select set_config('agent_runtime.area_id', '*', true);
update releases r set last_active_at = e.at
  from (select area_id, details ->> 'releaseId' as id, max(at) as at from area_events where type = 'release.activated' group by 1, 2) e
  where r.area_id = e.area_id and r.id = e.id;
update releases r set last_active_at = coalesce(last_active_at, a.activated_at) from active_releases a where a.area_id = r.area_id and a.release_id = r.id;

create function note_active_release() returns trigger language plpgsql as $$
begin
  update releases set last_active_at = new.activated_at where area_id = new.area_id and id = new.release_id;
  return null;
end
$$;
create trigger active_release_noted after insert or update of release_id on active_releases for each row execute function note_active_release();

-- What a package uses of another one belongs to both: to the budget of the one that called, which holds above it, and to that of the one that was
-- called. For the area, for a person and for an access key it counts once.
--
-- `callers`: the packages of the runs above, of a run with which a step or an agent of another package began. Such a run has a line of its own here.
-- What it may use is a part of that of the run above all others, so it is set aside only for its own package and its agents.
alter table budget_runs add column callers text[] not null default '{}';

-- `called`: what a package has used because another one called it, with the package itself first: `credit-check new-offer`. It stands in the line of
-- `package` too, so both together say what any group of packages has used.
alter table budget_days drop constraint budget_days_kind_check;
alter table budget_days add constraint budget_days_kind_check check (kind in ('area', 'package', 'agent', 'person', 'key', 'called'));

-- The run itself and those above it, up to the one that no step has started.
create function runs_above(p_area text, p_run text, out ids text[], out packages text[]) language sql stable as $$
  with recursive up as (
    select id, package, parent_run_id, 1 as level from runs where area_id = p_area and id = p_run
    union all select r.id, r.package, r.parent_run_id, up.level + 1 from up join runs r on r.area_id = p_area and r.id = up.parent_run_id
  )
  select array_agg(id order by level), array_agg(package order by level) from up
$$;

create function called_subject(p_package text, p_callers text[]) returns table (kind text, subject text) language sql immutable as $$
  select 'called', p_package || ' ' || string_agg(one, ' ' order by one) from (select distinct one from unnest(p_callers) one) each having count(*) > 0
$$;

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
  return null;
end
$$;

create or replace function note_budget_work() returns trigger language plpgsql as $$
declare
  was constant int := coalesce((old.state in ('queued', 'running'))::int, 0);
  works constant int := (new.state in ('queued', 'running'))::int;
  -- somebody lets a run go again that had failed: it gets the budget of its package once more
  again constant boolean := old.ended_at is not null and new.ended_at is null;
  above text[] := array[new.id];
begin
  if new.parent_run_id is not null then
    above := (runs_above(new.area_id, new.id)).ids;
    perform 1 from budget_runs where area_id = new.area_id and run_id = any (above) order by run_id for update;
  end if;
  update budget_runs b set working = case when b.begun_at is null then 0 else greatest(0, b.working + works - was) end,
      waits_budget = case when b.run_id = new.id and new.ended_at is not null then null else b.waits_budget end, waits_subject = case when b.run_id = new.id and new.ended_at is not null then null else b.waits_subject end,
      used_usd = case when b.run_id = new.id and again then 0 else b.used_usd end, used_tokens = case when b.run_id = new.id and again then 0 else b.used_tokens end,
      agents = case when b.run_id = new.id and again then coalesce((select jsonb_object_agg(key, value - 'usedUsd' - 'usedTokens') from jsonb_each(b.agents)), '{}') else b.agents end
    where b.area_id = new.area_id and b.run_id = any (above);
  return null;
end
$$;

-- A run that another package has called counts as one for its own package and its agents, and not once more for the area, the person and the key.
create function budget_subjects_begun(p_package text, p_agents text[], p_person text, p_key text, p_callers text[]) returns table (kind text, subject text) language sql immutable as $$
  select s.kind, s.subject from budget_subjects(p_package, p_agents, p_person, p_key) s where cardinality(p_callers) = 0 or s.kind in ('package', 'agent')
  union all select * from called_subject(p_package, p_callers)
$$;

create or replace function begin_budget_runs(p_area text, p_runs text[], p_at timestamptz) returns void language plpgsql as $$
begin
  perform hold_budget_days(p_area, false);
  with begun as (
    update budget_runs set begun_at = p_at, working = 1, waits_budget = null, waits_subject = null
      where area_id = p_area and run_id = any (p_runs) and begun_at is null returning *
  )
  insert into budget_days as d (area_id, kind, subject, day, part, runs)
    select p_area, s.kind, s.subject, (p_at at time zone c.time_zone)::date, budget_part(b.run_id), count(*)
      from begun b join budget_areas c on c.area_id = p_area cross join lateral budget_subjects_begun(b.package, array(select jsonb_object_keys(b.agents)), b.person_id, b.access_key, b.callers) s
      group by 2, 3, 4, 5 order by 2, 3, 4, 5
    on conflict (area_id, kind, subject, day, part) do update set runs = d.runs + excluded.runs;
end
$$;

create or replace function count_budget_days(p_area text, p_zone text, p_from date, p_at timestamptz, p_in numeric, p_out numeric) returns void language plpgsql as $$
declare
  since constant timestamptz := p_from::timestamp at time zone p_zone;
begin
  perform hold_budget_days(p_area, true);
  insert into budget_areas as a (area_id, time_zone, counted_from, counted_at, dearest_in, dearest_out) values (p_area, p_zone, p_from, p_at, p_in, p_out)
    on conflict (area_id) do update set time_zone = excluded.time_zone, counted_from = excluded.counted_from, counted_at = excluded.counted_at, dearest_in = excluded.dearest_in, dearest_out = excluded.dearest_out;
  delete from budget_days where area_id = p_area;
  insert into budget_days (area_id, kind, subject, day, part, usd, guessed_usd, tokens)
    with calls as (
      select e.run_id, e.actor_id as agent, (e.at at time zone p_zone)::date as day, coalesce(sum((e.details ->> 'costUsd')::numeric), 0) as usd,
        coalesce(sum(t.tokens_in) filter (where e.details ->> 'costUsd' is null), 0) as guess_in, coalesce(sum(t.tokens_out) filter (where e.details ->> 'costUsd' is null), 0) as guess_out, sum(t.tokens_in + t.tokens_out) as tokens
      from run_events e cross join lateral (select
          coalesce((e.details #>> '{usage,input}')::bigint, 0) + coalesce((e.details #>> '{usage,cacheRead}')::bigint, 0) + coalesce((e.details #>> '{usage,cacheWrite}')::bigint, 0) as tokens_in,
          coalesce((e.details #>> '{usage,output}')::bigint, 0) as tokens_out) t
      where e.area_id = p_area and e.type = 'model.called' and e.at >= since group by 1, 2, 3
    ), whose as (
      select one.run_id, a.packages[1] as package, array_remove(a.packages, a.packages[1]) as callers, p.person_id, p.access_key from (select distinct run_id from calls) one
        cross join lateral runs_above(p_area, one.run_id) a cross join lateral payer_of_run(p_area, a.ids[cardinality(a.ids)]) p
    )
    select p_area, s.kind, s.subject, c.day, 0, sum(c.usd), sum(c.guess_in * p_in + c.guess_out * p_out) / 1000000, sum(c.tokens)
      from calls c join whose w using (run_id) cross join lateral (select * from budget_subjects(w.package, array[c.agent], w.person_id, w.access_key) union all select * from called_subject(w.package, w.callers)) s
      group by 2, 3, 4;
  -- cases that began, and calls of other packages. Those from before the area was counted have only the agents that a model was called for
  insert into budget_days as d (area_id, kind, subject, day, part, runs)
    select p_area, s.kind, s.subject, (one.begun at time zone p_zone)::date, 0, count(*)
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
      group by 2, 3, 4
    on conflict (area_id, kind, subject, day, part) do update set runs = d.runs + excluded.runs;
end
$$;

-- What a package costs because others have called it stands in lines of its own, so that a report can show it at both and count it once.
-- `callers`: the packages of the runs above, in their order and with a space between them. Empty: nobody has called it.
alter table usage_lines add column callers text not null default '';
do $$
begin
  execute format('alter table usage_lines drop constraint %I', (select conname from pg_constraint where conrelid = 'usage_lines'::regclass and contype = 'u'));
end
$$;
alter table usage_lines add constraint usage_lines_once unique (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre, callers);

create or replace function count_usage(p_area text, p_run text, p_day date, p_agent text, p_connection text, p_model text,
  p_calls int, p_without_price int, p_in bigint, p_cached bigint, p_out bigint, p_tools int, p_usd numeric) returns void language plpgsql as $$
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
  insert into usage_days as d (area_id, day, line, part, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs)
    values (p_area, p_day, found_line, budget_part(p_run), p_calls, p_without_price, p_in, p_cached, p_out, p_tools, p_usd, is_new[1]::int, is_new[2]::int, is_new[3]::int, is_new[4]::int, is_new[5]::int)
    on conflict (area_id, day, line, part) do update set calls = d.calls + excluded.calls, calls_without_price = d.calls_without_price + excluded.calls_without_price,
      tokens_in = d.tokens_in + excluded.tokens_in, tokens_cached = d.tokens_cached + excluded.tokens_cached, tokens_out = d.tokens_out + excluded.tokens_out, tools = d.tools + excluded.tools, usd = d.usd + excluded.usd,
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
      and l.agent = one.agent and l.connection = one.connection and l.model = one.model and l.cost_centre = one.cost_centre and l.callers = one.callers;
    if not found then
      update usage_lines set payer_kind = p_new_kind, payer = p_new_payer where area_id = p_area and id = one.id;
    else
      insert into usage_days as d (area_id, day, line, part, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs)
        select area_id, day, other, part, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs from usage_days where area_id = p_area and line = one.id
        on conflict (area_id, day, line, part) do update set calls = d.calls + excluded.calls, calls_without_price = d.calls_without_price + excluded.calls_without_price,
          tokens_in = d.tokens_in + excluded.tokens_in, tokens_cached = d.tokens_cached + excluded.tokens_cached, tokens_out = d.tokens_out + excluded.tokens_out, tools = d.tools + excluded.tools, usd = d.usd + excluded.usd,
          runs = d.runs + excluded.runs, day_runs = d.day_runs + excluded.day_runs, agent_runs = d.agent_runs + excluded.agent_runs, model_runs = d.model_runs + excluded.model_runs, both_runs = d.both_runs + excluded.both_runs;
      delete from usage_days where area_id = p_area and line = one.id;
      delete from usage_lines where area_id = p_area and id = one.id;
    end if;
  end loop;
end
$$;
