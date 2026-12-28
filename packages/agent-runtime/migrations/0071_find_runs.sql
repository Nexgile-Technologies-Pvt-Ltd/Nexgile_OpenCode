-- 0071_find_runs: runs are found by everything, with numbers that always fit the list (OBS-1, #2047).
--
-- `run_facts` has one short row for each run, with everything by which people look for runs, and `run_uses` one for each tool and each model
-- that a run has used. Triggers write them in the transaction that changes the run or adds the event. So nothing is missing or there twice after
-- a program was killed, an older program beside this one counts as well, and the numbers above a list are never of another moment than the list.
-- There are no sums that could be behind: a million of the short rows are read and added up in about a quarter of a second, for any filter.

create table run_facts (
  area_id text not null,
  run_id text not null,
  case_id text not null,
  at timestamptz not null,                         -- when the run was made, as in `runs`
  package text not null,
  workflow text not null,
  release_id text not null,
  state text not null,
  started_by_kind text not null,
  started_by text not null,
  error text,                                      -- the code alone
  cost_usd numeric not null default 0,
  worked_ms bigint default 0 check (worked_ms >= 0), -- how long it has worked, without the times at which it waited or was held; null: nobody knows
  working_since timestamptz,                       -- it works now, and this time is not in `worked_ms` yet
  by_calls boolean not null default false,         -- an agent of another kit works on it: its time is that of its calls
  uses text[] not null default '{}',               -- `tool:…`, `model:…` and `agent:…`, each once
  primary key (area_id, run_id),
  foreign key (area_id, run_id) references runs (area_id, id)
) with (fillfactor = 80);
create index run_facts_list_idx on run_facts (area_id, at desc, run_id desc);

create table run_uses (
  area_id text not null,
  run_id text not null,
  kind text not null check (kind in ('read', 'action', 'model')),
  name text not null,                              -- of the package; of a model its connection and its name; empty: the agent made it up, or no model is known
  times int not null default 0 check (times >= 0), -- calls that have ended
  errors int not null default 0 check (errors >= 0), -- those that failed, or of which nobody knows what became of them
  refused int not null default 0 check (refused >= 0),
  took_ms bigint not null default 0 check (took_ms >= 0), -- without the wait for a person
  cost_usd numeric not null default 0,
  primary key (area_id, run_id, kind, name),
  foreign key (area_id, run_id) references run_facts (area_id, run_id)
) with (fillfactor = 80);

-- Of an area with runs from before: those that were made before this one have no facts yet. The program counts them from the newest to the
-- oldest, beside its work, and then the row goes.
create table run_facts_left (
  area_id text primary key references areas (id),
  before_at timestamptz not null,
  before_id text not null
);

-- What people keep to find runs again.
create table run_tags (
  area_id text not null,
  run_id text not null,
  tag text not null check (length(tag) between 1 and 50),
  person_id text not null references people (id),
  at timestamptz not null,
  primary key (area_id, run_id, tag),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index run_tags_tag_idx on run_tags (area_id, tag, run_id);

create table run_views (
  area_id text not null references areas (id),
  id text not null,
  person_id text not null references people (id),
  name text not null check (length(name) between 1 and 100),
  is_shared boolean not null default false,        -- everybody of the area sees it; each of them finds their own runs with it
  query jsonb not null check (jsonb_typeof(query) = 'object'),
  version int not null default 1,                  -- goes up with each change
  created_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (area_id, id)
);
create unique index run_views_name_idx on run_views (area_id, person_id, lower(name));

grant select, insert, update on run_facts, run_uses to nexgile_agents;
grant select, insert, update, delete on run_facts_left, run_tags, run_views to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['run_facts', 'run_uses', 'run_facts_left', 'run_tags', 'run_views'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

create function ms_since(since timestamptz, until timestamptz) returns bigint language sql immutable as $$
  select greatest(0, (extract(epoch from until - since) * 1000)::bigint)
$$;

create function note_run_facts() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, error, cost_usd, working_since)
    values (new.area_id, new.id, new.case_id, new.created_at, new.package, new.workflow, new.release_id, new.state, new.started_by_kind, new.started_by, new.error ->> 'code',
      new.cost_usd + new.cost_rest, case when new.state = 'running' then clock_timestamp() end);
  else
    -- a run from before has no row yet: it gets one when it is counted, with everything
    update run_facts f set state = new.state, error = new.error ->> 'code', cost_usd = new.cost_usd + new.cost_rest,
      by_calls = new.door_agent is not null,
      uses = case when new.door_agent is null or f.uses @> array['agent:' || new.door_agent] then f.uses else f.uses || ('agent:' || new.door_agent) end,
      worked_ms = f.worked_ms + case when new.state <> 'running' and f.working_since is not null then ms_since(f.working_since, clock_timestamp()) else 0 end,
      working_since = case when new.state = 'running' and new.door_agent is null then coalesce(f.working_since, clock_timestamp()) end
    where f.area_id = new.area_id and f.run_id = new.id;
  end if;
  return null;
end
$$;
create trigger runs_facts_new after insert on runs for each row execute function note_run_facts();
create trigger runs_facts after update of state, error, cost_usd, cost_rest, door_agent on runs for each row
  when (new.state <> old.state or new.error is distinct from old.error or new.cost_usd <> old.cost_usd or new.cost_rest <> old.cost_rest or new.door_agent is distinct from old.door_agent)
  execute function note_run_facts();

-- Counts one event that ends a call of a model, a read or an action. A call begins with the last thing before it: for a model in the same step,
-- for a tool in the same request, so the wait for an approval is not in it. Only what is not personal is read. An event is looked up with
-- `between` and in the order of the keys, so that PostgreSQL takes the index of the keys also in a table that it has not counted yet: with `=` it
-- may read all events of the run for each of them.
create function count_run_use(e run_events) returns void language plpgsql as $$
declare
  said constant jsonb := coalesce(e.details, '{}');
  step constant text := said ->> 'step';
  request text := said ->> 'requestKey';
  used_kind text;
  used_name text := '';
  tag text;
  tags text[] := '{}';
  since timestamptz;
  unknown text;
  before int;
  ms bigint;
  ended int := 1;
  wrong int := 0;
  no int := 0;
begin
  if e.type = 'model.called' then
    used_kind := 'model';
    used_name := coalesce((said #>> '{model,connection}') || '/' || (said #>> '{model,model}'), '');
    if said ->> 'failure' is not null then wrong := 1; end if;
    tag := 'model:' || used_name;
    if e.actor_kind = 'agent' and e.actor_id is not null then tags := array['agent:' || e.actor_id]; end if;
    select b.at into since from run_events b where b.area_id = e.area_id and b.run_id = e.run_id and b.number < e.number and b.number >= e.number - 1000
      and (b.details ->> 'step' = step or starts_with(b.details ->> 'requestKey', step || '/')) order by b.number desc limit 1;
  else
    -- the end of a very large answer has nothing here but its key
    request := coalesce(request, regexp_replace(e.key, '/[^/]*/[^/]*$', ''));
    select case b.details #>> '{tool,kind}' when 'action' then 'action' else 'read' end, coalesce(b.details #>> '{tool,id}', '') into used_kind, used_name
      from run_events b where b.area_id = e.area_id and b.run_id = e.run_id and b.key between request || '/asked' and request || '/asked' order by b.key limit 1;
    used_kind := coalesce(used_kind, 'read');
    if used_name is null or said #>> '{problem,code}' = 'not_named' then used_name := ''; end if;
    tag := 'tool:' || used_name;
    if e.type = 'action.refused' then no := 1; elsif e.type <> 'action.done' then wrong := 1; end if;
    -- it was counted when nobody knew what had become of it: now somebody does
    if e.type <> 'action.unknown' then
      unknown := request || '/unknown/' || substring(e.key from '[^/]*$');
      select b.number into before from run_events b where b.area_id = e.area_id and b.run_id = e.run_id and b.key between unknown and unknown order by b.key limit 1;
    end if;
    if before is not null then
      ended := 0;
      wrong := wrong - 1;
    else
      select b.at into since from run_events b where b.area_id = e.area_id and b.run_id = e.run_id and b.number < e.number and b.number >= e.number - 1000
        and b.details ->> 'requestKey' = request order by b.number desc limit 1;
    end if;
  end if;
  ms := coalesce(ms_since(since, e.at), 0);
  if used_name <> '' then tags := tags || tag; end if;
  insert into run_uses as u (area_id, run_id, kind, name, times, errors, refused, took_ms, cost_usd)
    values (e.area_id, e.run_id, used_kind, left(used_name, 1000), ended, greatest(0, wrong), no, ms, coalesce((said ->> 'costUsd')::numeric, 0))
    on conflict (area_id, run_id, kind, name) do update set times = u.times + excluded.times, errors = greatest(0, u.errors + wrong), refused = u.refused + excluded.refused,
      took_ms = u.took_ms + excluded.took_ms, cost_usd = u.cost_usd + excluded.cost_usd;
  update run_facts f set uses = f.uses || array(select one from unnest(tags) one where one <> all (f.uses)), worked_ms = f.worked_ms + case when f.by_calls then ms else 0 end
    where f.area_id = e.area_id and f.run_id = e.run_id and (not f.uses @> tags or f.by_calls);
end
$$;

create function note_run_use() returns trigger language plpgsql as $$
begin
  if exists (select 1 from run_facts where area_id = new.area_id and run_id = new.run_id) then perform count_run_use(new); end if;
  return null;
end
$$;
create trigger run_events_use after insert on run_events for each row
  when (new.type in ('model.called', 'action.done', 'action.refused', 'action.failed', 'action.unknown')) execute function note_run_use();

-- Counts a run that is older than these tables, from its row and its record. Hold its row before. False: it was counted already.
create function count_old_run(p_area text, p_run text) returns boolean language plpgsql as $$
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
  end loop;
  return true;
end
$$;

-- The triggers hold back whoever writes a run until this is there. So each run is either here or has facts.
select set_config('agent_runtime.area_id', '*', true);
insert into run_facts_left (area_id, before_at, before_id) select id, 'infinity', '' from areas a where exists (select 1 from runs where area_id = a.id);

-- As in 0055, and what people wrote to find the run again.
create or replace function empty_run_values(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  update runs set input = 'null', input_digest = null, input_size = null, subject = null, search_subject = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error)
    where area_id = p_area and id = any (p_runs);
  -- the input stays part of what makes two calls the same: after this, the same key is refused and never done again
  update action_attempts set input = '{}', input_canonical = '', input_digest = '', input_size = null, key_fields = '[]', output = null, output_digest = null, output_size = null,
    error = without_words(error), proof = without_words(proof), contradiction = without_words(contradiction), note = '{}', notes = '[]'
    where area_id = p_area and run_id = any (p_runs);
  update observations set input = '{}', digest = '', deleted_at = coalesce(deleted_at, now()) where area_id = p_area and run_id = any (p_runs);
  update trigger_events set key = 'deleted ' || id, body = 'null', body_digest = null, body_size = null, error = without_words(error) where area_id = p_area and run_id = any (p_runs);
  delete from run_tags where area_id = p_area and run_id = any (p_runs);
end
$$;
