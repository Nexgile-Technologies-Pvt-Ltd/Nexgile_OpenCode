-- 0090_budgets: what an area, a package, an agent, a person and an access key use in a day, a week and a month, and what the runs at work have
-- set aside of it (ORG-2, #2054).
--
-- `budget_days` is counted in the transaction that writes the call of a model into the record, by a trigger. So the numbers of a budget are never
-- others than those of the record, nothing is missing or there twice after a program was killed, and an older program beside this one counts as
-- well. Nothing is counted in an area without a row in `budget_areas`: the program writes it when it counts the area for the first time.

create table budget_areas (
  area_id text primary key references areas (id),
  time_zone text not null,                         -- in which the days of `budget_days` are counted. When it is another one than that of the area, they are counted anew
  counted_from date not null,                      -- nothing is counted before this day
  counted_at timestamptz not null,
  -- US dollars for a million tokens of the dearest model that the area can use, for calls whose price nobody knows
  dearest_in numeric not null default 0 check (dearest_in >= 0),
  dearest_out numeric not null default 0 check (dearest_out >= 0)
);

create table budget_days (
  area_id text not null references areas (id),
  kind text not null check (kind in ('area', 'package', 'agent', 'person', 'key')),
  subject text not null,                           -- empty for the area; `package`; `package/agent`; the id of the person or of the access key
  day date not null,                               -- in the time zone of `budget_areas`
  part smallint not null,                          -- one of eight rows that belong together, so that runs side by side do not wait for each other
  usd numeric not null default 0,                  -- calls with a price, as in the record
  guessed_usd numeric not null default 0,          -- calls whose price nobody knows, at the price of the dearest model
  tokens bigint not null default 0,
  runs int not null default 0,                     -- cases that began, without the runs that a step starts
  primary key (area_id, kind, subject, day, part)
) with (fillfactor = 80);
create index budget_days_day_idx on budget_days (area_id, kind, day);

-- One for each run that somebody or something started, not for those that its steps start: what they cost belongs to it.
create table budget_runs (
  area_id text not null,
  run_id text not null,
  package text not null,
  person_id text,                                  -- in whose name it acts, or who started it
  access_key text,
  asked_at timestamptz not null,
  begun_at timestamptz,                            -- null: it waits
  until timestamptz,                               -- after this moment nothing is set aside for it any more: its deadline
  working int not null default 0 check (working >= 0), -- how many runs of it are at work now, with those that its steps started. 0: nothing is set aside
  -- the most that it may use, by the limits of its package, and what it has used of that
  most_usd numeric not null default 0 check (most_usd >= 0),
  most_tokens bigint not null default 0 check (most_tokens >= 0),
  used_usd numeric not null default 0,
  used_tokens bigint not null default 0,
  agents jsonb not null default '{}' check (jsonb_typeof(agents) = 'object'), -- the same for each agent: { "triage": { "usd": "0.10", "tokens": 90000, "usedUsd": 0.02, "usedTokens": 1200 } }
  waits_budget text,                               -- the budget that it waits for
  waits_subject text,                              -- of a budget for each person or each key: whose
  waits jsonb,                                     -- what the budget held in that moment, for the sentence on the page of the run
  primary key (area_id, run_id),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((waits_budget is null) = (waits_subject is null))
) with (fillfactor = 80);
create index budget_runs_work_idx on budget_runs (area_id) where working > 0;
create index budget_runs_line_idx on budget_runs (area_id, waits_budget, waits_subject, asked_at, run_id) where waits_budget is not null;

-- "Give more", only for the window that runs now.
create table budget_extras (
  area_id text not null references areas (id),
  id text not null,
  budget text not null,
  subject text not null,                           -- empty: of a budget for each person or each key, it is for all of them
  "window" text not null,                          -- `day:2027-03-28`, as in `limit_counters`
  what text not null check (what in ('money', 'tokens', 'runs')),
  amount numeric not null check (amount > 0),
  reason text not null,
  given_by text not null references people (id),
  given_at timestamptz not null,
  primary key (area_id, id)
);
create index budget_extras_window_idx on budget_extras (area_id, budget, "window");

-- What a budget has reached, once for each window and each size of the budget, so that nobody hears the same twice.
create table budget_marks (
  area_id text not null references areas (id),
  budget text not null,
  subject text not null,
  "window" text not null,
  "limit" numeric not null,                        -- with what was given on top
  mark text not null check (mark in ('50', '80', '100', 'stopped')), -- percent; `stopped`: a run waits or was refused because of it
  used numeric not null,
  at timestamptz not null,
  primary key (area_id, budget, subject, "window", "limit", mark)
);
create index budget_marks_at_idx on budget_marks (area_id, at desc);

grant select, insert, update on budget_areas, budget_runs to nexgile_agents;
grant select, insert, update, delete on budget_days to nexgile_agents;
-- what was given and what was reached is never changed, only deleted when its month is long over. The record of the area keeps it
grant select, insert, delete on budget_extras, budget_marks to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['budget_areas', 'budget_days', 'budget_runs', 'budget_extras', 'budget_marks'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

-- The run that began it all: the run itself, or the one above it that no step has started.
create function first_run_of(p_area text, p_run text) returns text language sql stable as $$
  with recursive up as (
    select id, parent_run_id from runs where area_id = p_area and id = p_run
    union all select r.id, r.parent_run_id from up join runs r on r.area_id = p_area and r.id = up.parent_run_id
  )
  select id from up where parent_run_id is null
$$;

-- For whom a run counts that no step has started.
create function payer_of_run(p_area text, p_run text, out person_id text, out access_key text) language sql stable as $$
  select coalesce(s.for_person, case when r.started_by_kind = 'person' then r.started_by end), k.id
    from runs r left join starts s on s.area_id = r.area_id and s.run_id = r.id
      left join access_keys k on k.area_id = r.area_id and k.id = coalesce(s.access_key, case when r.started_by_kind = 'api' then r.started_by end)
    where r.area_id = p_area and r.id = p_run
$$;

-- Everything whose budgets a run or a call counts for.
create function budget_subjects(p_package text, p_agents text[], p_person text, p_key text) returns table (kind text, subject text) language sql immutable as $$
  select 'area', '' union all select 'package', p_package
  union all select 'agent', p_package || '/' || one from unnest(p_agents) one where one is not null
  union all select 'person', p_person where p_person is not null
  union all select 'key', p_key where p_key is not null
$$;

create function budget_part(p_run text) returns smallint language sql immutable as $$ select (((hashtext(p_run) % 8) + 8) % 8)::smallint $$;

-- Whoever counts one call holds this together with the others, and whoever counts all days anew has it alone.
create function hold_budget_days(p_area text, alone boolean) returns void language plpgsql as $$
begin
  if alone then perform pg_advisory_xact_lock(hashtextextended('budget_days:' || p_area, 0));
  else perform pg_advisory_xact_lock_shared(hashtextextended('budget_days:' || p_area, 0));
  end if;
end
$$;

create function note_budget_use() returns trigger language plpgsql as $$
declare
  counted budget_areas;
  said constant jsonb := coalesce(new.details, '{}');
  tokens_in constant bigint := coalesce((said #>> '{usage,input}')::bigint, 0) + coalesce((said #>> '{usage,cacheRead}')::bigint, 0) + coalesce((said #>> '{usage,cacheWrite}')::bigint, 0);
  tokens_out constant bigint := coalesce((said #>> '{usage,output}')::bigint, 0);
  cost constant numeric := (said ->> 'costUsd')::numeric;
  guessed numeric := 0;
  first text;
  whose record;
begin
  perform hold_budget_days(new.area_id, false);
  select * into counted from budget_areas where area_id = new.area_id;
  if not found then return null; end if;
  if cost is null then guessed := (tokens_in * counted.dearest_in + tokens_out * counted.dearest_out) / 1000000; end if;
  if coalesce(cost, 0) = 0 and guessed = 0 and tokens_in + tokens_out = 0 then return null; end if;
  first := first_run_of(new.area_id, new.run_id);
  update budget_runs b set used_usd = b.used_usd + coalesce(cost, guessed), used_tokens = b.used_tokens + tokens_in + tokens_out,
      agents = case when b.agents ? new.actor_id then jsonb_set(b.agents, array[new.actor_id], (b.agents -> new.actor_id) || jsonb_build_object(
        'usedUsd', coalesce((b.agents #>> array[new.actor_id, 'usedUsd'])::numeric, 0) + coalesce(cost, guessed), 'usedTokens', coalesce((b.agents #>> array[new.actor_id, 'usedTokens'])::bigint, 0) + tokens_in + tokens_out)) else b.agents end
    where b.area_id = new.area_id and b.run_id = first returning b.person_id, b.access_key into whose;
  if not found then select * into whose from payer_of_run(new.area_id, first); end if;
  insert into budget_days as d (area_id, kind, subject, day, part, usd, guessed_usd, tokens)
    select new.area_id, s.kind, s.subject, (new.at at time zone counted.time_zone)::date, budget_part(first), coalesce(cost, 0), guessed, tokens_in + tokens_out
      from runs r cross join lateral budget_subjects(r.package, array[new.actor_id], whose.person_id, whose.access_key) s
      where r.area_id = new.area_id and r.id = new.run_id order by s.kind, s.subject
    on conflict (area_id, kind, subject, day, part) do update set usd = d.usd + excluded.usd, guessed_usd = d.guessed_usd + excluded.guessed_usd, tokens = d.tokens + excluded.tokens;
  return null;
end
$$;
create trigger run_events_budget after insert on run_events for each row when (new.type = 'model.called') execute function note_budget_use();

-- How many runs of a case are at work. While it waits for a person or for a time, or is held by a stop, nothing is set aside for it.
create function note_budget_work() returns trigger language plpgsql as $$
declare
  is_first constant boolean := new.parent_run_id is null;
  was constant int := coalesce((old.state in ('queued', 'running'))::int, 0);
  works constant int := (new.state in ('queued', 'running'))::int;
  -- somebody lets a run go again that had failed: it gets the budget of its package once more
  again constant boolean := is_first and old.ended_at is not null and new.ended_at is null;
begin
  update budget_runs b set working = case when b.begun_at is null then 0 else greatest(0, b.working + works - was) end,
      waits_budget = case when is_first and new.ended_at is not null then null else b.waits_budget end, waits_subject = case when is_first and new.ended_at is not null then null else b.waits_subject end,
      used_usd = case when again then 0 else b.used_usd end, used_tokens = case when again then 0 else b.used_tokens end,
      agents = case when again then coalesce((select jsonb_object_agg(key, value - 'usedUsd' - 'usedTokens') from jsonb_each(b.agents)), '{}') else b.agents end
    where b.area_id = new.area_id and b.run_id = case when is_first then new.id else first_run_of(new.area_id, new.id) end;
  return null;
end
$$;
create trigger runs_budget_inner after insert on runs for each row when (new.parent_run_id is not null) execute function note_budget_work();
create trigger runs_budget after update of state on runs for each row
  when ((new.state in ('queued', 'running')) <> (old.state in ('queued', 'running')) or (new.ended_at is null) <> (old.ended_at is null)) execute function note_budget_work();

-- These runs begin: from now on, what they may use is set aside, and each counts as one run of today.
create function begin_budget_runs(p_area text, p_runs text[], p_at timestamptz) returns void language plpgsql as $$
begin
  perform hold_budget_days(p_area, false);
  with begun as (
    update budget_runs set begun_at = p_at, working = 1, waits_budget = null, waits_subject = null
      where area_id = p_area and run_id = any (p_runs) and begun_at is null returning *
  )
  insert into budget_days as d (area_id, kind, subject, day, part, runs)
    select p_area, s.kind, s.subject, (p_at at time zone c.time_zone)::date, budget_part(b.run_id), count(*)
      from begun b join budget_areas c on c.area_id = p_area cross join lateral budget_subjects(b.package, array(select jsonb_object_keys(b.agents)), b.person_id, b.access_key) s
      group by 2, 3, 4, 5 order by 2, 3, 4, 5
    on conflict (area_id, kind, subject, day, part) do update set runs = d.runs + excluded.runs;
end
$$;

-- Counts an area anew from the record, from this day on. Nobody counts meanwhile. `p_in` and `p_out`: `dearest_in` and `dearest_out`.
create function count_budget_days(p_area text, p_zone text, p_from date, p_at timestamptz, p_in numeric, p_out numeric) returns void language plpgsql as $$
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
      select one.run_id, r.package, p.person_id, p.access_key from (select distinct run_id from calls) one join runs r on r.area_id = p_area and r.id = one.run_id
        cross join lateral payer_of_run(p_area, first_run_of(p_area, one.run_id)) p
    )
    select p_area, s.kind, s.subject, c.day, 0, sum(c.usd), sum(c.guess_in * p_in + c.guess_out * p_out) / 1000000, sum(c.tokens)
      from calls c join whose w using (run_id) cross join lateral budget_subjects(w.package, array[c.agent], w.person_id, w.access_key) s
      group by 2, 3, 4;
  -- cases that began. Those from before the area was counted have only the agents that a model was called for
  insert into budget_days as d (area_id, kind, subject, day, part, runs)
    select p_area, s.kind, s.subject, (one.begun at time zone p_zone)::date, 0, count(*)
      from (
        select b.package, array(select jsonb_object_keys(b.agents)) as agents, b.person_id, b.access_key, b.begun_at as begun from budget_runs b where b.area_id = p_area and b.begun_at >= since
        union all
        select r.package, coalesce(f.agents, '{}'), p.person_id, p.access_key, r.created_at
          from runs r left join starts t on t.area_id = r.area_id and t.run_id = r.id cross join lateral payer_of_run(p_area, r.id) p
            left join lateral (select array_agg(distinct substring(u from 7)) as agents from run_facts x cross join unnest(x.uses) u where x.area_id = r.area_id and x.run_id = r.id and starts_with(u, 'agent:')) f on true
          where r.area_id = p_area and r.parent_run_id is null and r.created_at >= since and (t.run_id is null or t.begun_at is not null)
            and not exists (select 1 from budget_runs b where b.area_id = r.area_id and b.run_id = r.id)
      ) one cross join lateral budget_subjects(one.package, one.agents, one.person_id, one.access_key) s
      group by 2, 3, 4
    on conflict (area_id, kind, subject, day, part) do update set runs = d.runs + excluded.runs;
end
$$;
