-- 0170_times_of_models: how long the models take, for the page of the models and for finding runs (SEE-1, #2194).
-- docs/agents/models.md#how-long-a-model-takes
--
-- An event `model.called` that was measured says how long the call took. `model_calls` has one short row for each of them, so that the numbers of a
-- week come from a table that has nothing else, and not from the record of every run. A trigger writes it in the transaction that adds the event,
-- as those of `run_facts`: nothing is missing or there twice after a program was killed. Nothing in it is personal.

create table model_calls (
  area_id text not null,
  run_id text not null,
  number int not null,                             -- of its event in the record of the run
  at timestamptz not null,                         -- when the call was over
  role text not null,
  connection text not null,                        -- empty: no model was asked
  model text not null,
  failure text,                                    -- a code; null: it gave an answer
  ms double precision not null check (ms >= 0),    -- the whole call, with the tries that failed
  first_word_ms double precision check (first_word_ms >= 0), -- from the moment at which the request went out; null: it wrote no word
  writing_ms double precision check (writing_ms >= 0), -- from the first word to the last one; null: all came at once
  words int not null check (words >= 0),
  thinking bigint check (thinking >= 0),           -- tokens; null: the vendor does not tell it, which is not 0
  cached bigint check (cached >= 0),               -- the same for its cache
  primary key (area_id, run_id, number),
  foreign key (area_id, run_id) references run_facts (area_id, run_id)
);

-- What a run used, for whoever looks for runs by it. Null: nobody has counted or told it.
alter table run_facts
  add column tokens_in bigint check (tokens_in >= 0),       -- with those that came from the cache of a vendor
  add column tokens_cached bigint check (tokens_cached >= 0), -- of the calls whose vendors tell it
  add column tokens_out bigint check (tokens_out >= 0),     -- with those for thinking
  add column tokens_thinking bigint check (tokens_thinking >= 0), -- of the calls whose vendors tell it
  add column first_word_ms bigint check (first_word_ms >= 0); -- until the first word that a person could read; of an answer in a conversation that is over: until they saw it

-- When the person saw the first words of the answer. Null: there are none yet, or it is from before this column.
alter table conversation_turns add column first_shown_at timestamptz;

grant select, insert, update on model_calls to nexgile_agents;
alter table model_calls enable row level security;
alter table model_calls force row level security;
create policy one_area on model_calls
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- A new run has used nothing yet. One from before that goes on gets its sums with its next call, from all of its calls.
alter table run_facts alter column tokens_in set default 0, alter column tokens_out set default 0;

-- The tokens of all calls of a run, from its record. Before measuring, nobody told the tokens for thinking, and 0 from a cache could mean both.
create function count_tokens(p_area text, p_run text) returns void language sql as $$
  update run_facts f set tokens_in = s.tokens_in, tokens_cached = s.cached, tokens_out = s.tokens_out, tokens_thinking = s.thinking from (
    select coalesce(sum(coalesce((details #>> '{usage,input}')::bigint, 0) + coalesce((details #>> '{usage,cacheRead}')::bigint, 0) + coalesce((details #>> '{usage,cacheWrite}')::bigint, 0)), 0) as tokens_in,
      sum(coalesce((details #>> '{measured,cached}')::bigint, nullif((details #>> '{usage,cacheRead}')::bigint, 0))) as cached,
      coalesce(sum((details #>> '{usage,output}')::bigint), 0) as tokens_out, sum((details #>> '{measured,thinking}')::bigint) as thinking
    from run_events where area_id = p_area and run_id = p_run and type = 'model.called'
  ) s where f.area_id = p_area and f.run_id = p_run
$$;

-- Keeps one call that was measured, and when the first word of the run was there.
create function keep_model_call(e run_events) returns void language plpgsql as $$
declare
  said constant jsonb := coalesce(e.details, '{}');
  measured constant jsonb := said -> 'measured';
begin
  if jsonb_typeof(measured) is distinct from 'object' then return; end if;
  insert into model_calls (area_id, run_id, number, at, role, connection, model, failure, ms, first_word_ms, writing_ms, words, thinking, cached)
    values (e.area_id, e.run_id, e.number, e.at, coalesce(said ->> 'role', ''), coalesce(said #>> '{model,connection}', ''), coalesce(said #>> '{model,model}', ''), said ->> 'failure', (measured ->> 'ms')::double precision,
      (measured ->> 'firstWordMs')::double precision, (measured ->> 'writingMs')::double precision, coalesce((measured ->> 'words')::int, 0), (measured ->> 'thinking')::bigint, (measured ->> 'cached')::bigint);
  if measured ->> 'firstWordMs' is not null then
    -- a clock that was set in between must not put the word before the run or behind the answer
    update run_facts f set first_word_ms = least(f.first_word_ms, ms_since(f.at, least(e.at,
        (measured ->> 'beganAt')::timestamptz + (coalesce((measured ->> 'sentMs')::double precision, 0) + (measured ->> 'firstWordMs')::double precision) * interval '1 millisecond')))
      where f.area_id = e.area_id and f.run_id = e.run_id;
  end if;
end
$$;

create function note_model_call() returns trigger language plpgsql as $$
declare
  said constant jsonb := coalesce(new.details, '{}');
  cached constant bigint := coalesce((said #>> '{measured,cached}')::bigint, nullif((said #>> '{usage,cacheRead}')::bigint, 0));
  thinking constant bigint := (said #>> '{measured,thinking}')::bigint;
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
      tokens_thinking = case when thinking is null then tokens_thinking else coalesce(tokens_thinking, 0) + thinking end
      where area_id = new.area_id and run_id = new.run_id;
  end if;
  return null;
end
$$;
create trigger run_events_use_model after insert on run_events for each row when (new.type = 'model.called') execute function note_model_call();

-- How long the person waited for the first words of the answer. Null: the run is no answer, or nobody has noted it.
create function first_shown_ms(p_area text, p_run text) returns bigint language sql stable as $$
  select ms_since(said_at, first_shown_at) from conversation_turns where area_id = p_area and run_id = p_run and first_shown_at is not null
$$;

-- As in 0156, and in the end when the person saw the first words of the answer.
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
      first_word_ms = case when new.ended_at is null or new.workflow not like 'chat:%' then f.first_word_ms else coalesce(first_shown_ms(new.area_id, new.id), f.first_word_ms) end
    where f.area_id = new.area_id and f.run_id = new.id;
  end if;
  return null;
end
$$;

-- As in 0071, with what a run used and how long its models took.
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
  insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, error, cost_usd, worked_ms, working_since, by_calls, uses)
    values (p_area, p_run, r.case_id, r.created_at, r.package, r.workflow, r.release_id, r.state, r.started_by_kind, r.started_by, r.error ->> 'code', r.cost_usd + r.cost_rest, worked,
      case when r.state = 'running' and r.door_agent is null then until end, r.door_agent is not null, case when r.door_agent is null then '{}' else array['agent:' || r.door_agent] end);
  for e in select * from run_events where area_id = p_area and run_id = p_run and type in ('model.called', 'action.done', 'action.refused', 'action.failed', 'action.unknown') order by number loop
    perform count_run_use(e);
    if e.type = 'model.called' then perform keep_model_call(e); end if;
  end loop;
  if r.ended_at is not null then update run_facts set first_word_ms = coalesce(first_shown_ms(p_area, p_run), first_word_ms) where area_id = p_area and run_id = p_run; end if;
  if r.record_deleted_by is null then
    perform count_tokens(p_area, p_run);
  else
    update run_facts set tokens_in = null, tokens_out = null where area_id = p_area and run_id = p_run;
  end if;
  return true;
end
$$;
