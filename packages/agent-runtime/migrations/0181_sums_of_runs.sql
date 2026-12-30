-- 0181_sums_of_runs: how long a run waited for people, how many calls of tools it made and what the cache of its models saved, for the numbers above
-- the runs (SEE-3, #2196). docs/agents/console.md#six-numbers-above-the-runs
--
-- As the other facts of a run (0071, 0171), each is one number in `run_facts`, written in the transaction that changes the run. So a card adds up a
-- million short rows and reads no record.

alter table run_facts
  add column person_ms bigint check (person_ms >= 0),     -- for so long it waited for the answers of people, two that were asked at the same time counted once; 0: it asked nobody, or nobody has answered yet
  add column tool_calls bigint check (tool_calls >= 0),   -- reads and actions that have ended, also those that were refused
  add column saved_usd numeric;                           -- by the caches of the vendors; below 0: writing into them cost more; null: no vendor told anything of a cache, or nobody set a price
-- Null in the first two: from before these columns, and nobody has counted it yet. A new run begins with nothing.
alter table run_facts alter column person_ms set default 0, alter column tool_calls set default 0;

-- Of an area with runs from before: those that were made before this one do not have these numbers yet, and maybe not those of 0171. The program counts
-- them from the newest to the oldest, beside its work, and then the row goes.
create table run_sums_left (
  area_id text primary key references areas (id),
  before_at timestamptz not null,
  before_id text not null
);

-- Which numbers a person wants to see above the runs of an area, in their order. Without a row: the usual ones.
create table run_looks (
  area_id text not null references areas (id),
  person_id text not null references people (id),
  cards text[] not null check (cardinality(cards) between 1 and 6),
  changed_at timestamptz not null,
  primary key (area_id, person_id)
);

grant select, insert, update, delete on run_sums_left to nexgile_agents;
grant select, insert, update on run_looks to nexgile_agents;
do $$
declare
  named text;
begin
  foreach named in array array['run_sums_left', 'run_looks'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

-- How long people let a run wait: for a yes, or for an answer. `p_until`: when the run ended, for what was still open then. Null: it goes on, and what
-- is open does not count yet.
create function waited_for_people(p_area text, p_run text, p_until timestamptz) returns bigint language sql stable as $$
  select coalesce(sum(ms_since(lower(span), upper(span))), 0)::bigint from unnest((
    select range_agg(tstzrange(since, ended)) from (
      select created_at, coalesce(ended_at, p_until) from approvals where area_id = p_area and run_id = p_run
      union all select created_at, coalesce(ended_at, p_until) from questions where area_id = p_area and run_id = p_run
    ) asked (since, ended) where ended > since
  )) as spans (span)
$$;

create function note_tool_calls() returns trigger language plpgsql as $$
begin
  -- null stays null: whoever counts the run adds up all of them
  update run_facts set tool_calls = tool_calls + new.times - case when tg_op = 'UPDATE' then old.times else 0 end where area_id = new.area_id and run_id = new.run_id;
  return null;
end
$$;
create trigger run_uses_calls_new after insert on run_uses for each row when (new.kind <> 'model' and new.times > 0) execute function note_tool_calls();
create trigger run_uses_calls after update of times on run_uses for each row when (new.kind <> 'model' and new.times <> old.times) execute function note_tool_calls();

-- As in 0171, with what the caches saved.
create or replace function count_tokens(p_area text, p_run text) returns void language sql as $$
  update run_facts f set tokens_in = s.tokens_in, tokens_cached = s.cached, tokens_out = s.tokens_out, tokens_thinking = s.thinking, saved_usd = s.saved from (
    select coalesce(sum(coalesce((details #>> '{usage,input}')::bigint, 0) + coalesce((details #>> '{usage,cacheRead}')::bigint, 0) + coalesce((details #>> '{usage,cacheWrite}')::bigint, 0)), 0) as tokens_in,
      sum(coalesce((details #>> '{measured,cached}')::bigint, nullif((details #>> '{usage,cacheRead}')::bigint, 0))) as cached,
      coalesce(sum((details #>> '{usage,output}')::bigint), 0) as tokens_out, sum((details #>> '{measured,thinking}')::bigint) as thinking, sum((details #>> '{measured,savedUsd}')::numeric) as saved
    from run_events where area_id = p_area and run_id = p_run and type = 'model.called'
  ) s where f.area_id = p_area and f.run_id = p_run
$$;

-- As in 0171, with what the caches saved.
create or replace function note_model_call() returns trigger language plpgsql as $$
declare
  said constant jsonb := coalesce(new.details, '{}');
  cached constant bigint := coalesce((said #>> '{measured,cached}')::bigint, nullif((said #>> '{usage,cacheRead}')::bigint, 0));
  thinking constant bigint := (said #>> '{measured,thinking}')::bigint;
  saved constant numeric := (said #>> '{measured,savedUsd}')::numeric;
  counted bigint;
begin
  select tokens_in into counted from run_facts where area_id = new.area_id and run_id = new.run_id for update;
  -- a run from before `run_facts` that nobody has counted yet: `count_old_run` does all of this
  if not found then return null; end if;
  perform keep_model_call(new);
  if counted is null then
    perform count_tokens(new.area_id, new.run_id);
  else
    update run_facts set
      tokens_in = tokens_in + coalesce((said #>> '{usage,input}')::bigint, 0) + coalesce((said #>> '{usage,cacheRead}')::bigint, 0) + coalesce((said #>> '{usage,cacheWrite}')::bigint, 0),
      tokens_out = tokens_out + coalesce((said #>> '{usage,output}')::bigint, 0),
      -- null and null stays null: a sum of which nobody has told anything is not 0
      tokens_cached = case when cached is null then tokens_cached else coalesce(tokens_cached, 0) + cached end,
      tokens_thinking = case when thinking is null then tokens_thinking else coalesce(tokens_thinking, 0) + thinking end,
      saved_usd = case when saved is null then saved_usd else coalesce(saved_usd, 0) + saved end
      where area_id = new.area_id and run_id = new.run_id;
  end if;
  return null;
end
$$;

-- As in 0171, and how long people let it wait: when it goes on after a wait, and when it is over.
create or replace function note_run_facts() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, error, cost_usd, working_since, cost_centre)
    values (new.area_id, new.id, new.case_id, new.created_at, new.package, new.workflow, new.release_id, new.state, new.started_by_kind, new.started_by, new.error ->> 'code',
      new.cost_usd + new.cost_rest, case when new.state = 'running' then clock_timestamp() end, new.cost_centre);
  else
    -- a run from before has no row yet: it gets one when it is counted, with everything
    update run_facts f set state = new.state, error = new.error ->> 'code', cost_usd = new.cost_usd + new.cost_rest,
      by_calls = new.door_agent is not null,
      uses = case when new.door_agent is null or f.uses @> array['agent:' || new.door_agent] then f.uses else f.uses || ('agent:' || new.door_agent) end,
      worked_ms = f.worked_ms + case when new.state <> 'running' and f.working_since is not null then ms_since(f.working_since, clock_timestamp()) else 0 end,
      working_since = case when new.state = 'running' and new.door_agent is null then coalesce(f.working_since, clock_timestamp()) end,
      first_word_ms = case when new.ended_at is null or new.workflow not like 'chat:%' then f.first_word_ms else coalesce(first_shown_ms(new.area_id, new.id), f.first_word_ms) end,
      person_ms = case when new.state <> old.state and (old.state = 'waiting' or new.ended_at is not null) then waited_for_people(new.area_id, new.id, new.ended_at) else f.person_ms end
    where f.area_id = new.area_id and f.run_id = new.id;
  end if;
  return null;
end
$$;

-- What `run_facts` does not have yet of a run that was counted before these columns. Hold its row before.
create function count_sums(p_area text, p_run text) returns void language plpgsql as $$
declare
  f run_facts;
  r runs;
begin
  select * into f from run_facts where area_id = p_area and run_id = p_run for update;
  if not found then return; end if;
  if f.tool_calls is null then
    update run_facts set tool_calls = (select coalesce(sum(times), 0) from run_uses where area_id = p_area and run_id = p_run and kind <> 'model') where area_id = p_area and run_id = p_run;
  end if;
  select * into r from runs where area_id = p_area and id = p_run;
  -- the rest stood in its record: whoever deleted that has deleted this, and nobody knows it
  if r.record_deleted_by is not null then return; end if;
  if f.person_ms is null then update run_facts set person_ms = waited_for_people(p_area, p_run, r.ended_at) where area_id = p_area and run_id = p_run; end if;
  if f.tokens_in is null then perform count_tokens(p_area, p_run); end if;
end
$$;

-- As in 0171, with the numbers of this file.
create or replace function count_old_run(p_area text, p_run text) returns boolean language plpgsql as $$
declare
  r runs;
  e run_events;
  until timestamptz;
  worked bigint;
begin
  if exists (select 1 from run_facts where area_id = p_area and run_id = p_run) then return false; end if;
  select * into r from runs where area_id = p_area and id = p_run;
  if not found then return false; end if;
  until := coalesce(r.ended_at, clock_timestamp());
  if r.record_deleted_by is not null then
    worked := null;                                -- when it waited was in its record
  elsif r.started_at is null or r.door_agent is not null then
    worked := 0;
  else
    select greatest(0, ms_since(r.started_at, until) - coalesce(sum(ms_since(lower(span), upper(span))), 0)) into worked from unnest((
      select range_agg(tstzrange(greatest(since, r.started_at), least(coalesce(ended, until), until))) from (
        select created_at, ended_at from approvals where area_id = p_area and run_id = p_run
        union all select created_at, ended_at from questions where area_id = p_area and run_id = p_run
        union all select started_at, ended_at from run_steps where area_id = p_area and run_id = p_run and kind in ('wait', 'workflow')
      ) waits (since, ended) where since < until and coalesce(ended, until) > r.started_at and coalesce(ended, until) >= since
    )) as spans (span);
  end if;
  insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, error, cost_usd, worked_ms, working_since, by_calls, uses, person_ms)
    values (p_area, p_run, r.case_id, r.created_at, r.package, r.workflow, r.release_id, r.state, r.started_by_kind, r.started_by, r.error ->> 'code', r.cost_usd + r.cost_rest, worked,
      case when r.state = 'running' and r.door_agent is null then until end, r.door_agent is not null, case when r.door_agent is null then '{}' else array['agent:' || r.door_agent] end,
      case when r.record_deleted_by is null then waited_for_people(p_area, p_run, r.ended_at) end);
  for e in select * from run_events where area_id = p_area and run_id = p_run and type in ('model.called', 'action.done', 'action.refused', 'action.failed', 'action.unknown') order by number loop
    perform count_run_use(e);
    if e.type = 'model.called' then perform keep_model_call(e); end if;
  end loop;
  if r.ended_at is not null then update run_facts set first_word_ms = coalesce(first_shown_ms(p_area, p_run), first_word_ms) where area_id = p_area and run_id = p_run; end if;
  if r.record_deleted_by is null then
    perform count_tokens(p_area, p_run);
  else
    update run_facts set tokens_in = null, tokens_out = null, tool_calls = null where area_id = p_area and run_id = p_run;
  end if;
  return true;
end
$$;

-- The triggers hold back whoever writes a run until this is there. So each run either has these numbers or is counted later.
select set_config('agent_runtime.area_id', '*', true);
insert into run_sums_left (area_id, before_at, before_id) select id, 'infinity', '' from areas a where exists (select 1 from run_facts where area_id = a.id);
