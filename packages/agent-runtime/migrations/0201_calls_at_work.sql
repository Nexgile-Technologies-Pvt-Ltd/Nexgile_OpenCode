-- 0201_calls_at_work: a run that is canceled keeps the call of a model that it was in, with its cost (SEE-7, #2217). docs/agents/stops.md#a-call-of-a-model
--
-- A row for each call that is on its way: it is written just before the model is asked, and the event that tells the call in the record takes it away,
-- in the same transaction. When a run ends and a row is still there, the end writes that event itself: from `said`, when whoever made the call has said
-- what came of it, and else from `most`, because the program that made it is gone. So a call that was paid is in the record once, also when a program
-- was killed at that moment. A program of the version before writes no row, and its runs end as they always did.
create table calls_at_work (
  area_id text not null,
  run_id text not null,
  key text not null,                               -- the durable step in which the model is asked
  event_key text not null,                         -- the name of the event that tells the call
  actor jsonb not null check (jsonb_typeof(actor) = 'object'),
  most jsonb not null check (jsonb_typeof(most) = 'object'), -- that event, with the most that the call can have cost
  said jsonb check (jsonb_typeof(said) = 'array'), -- what came of it, as the events with their names. Null: nobody has said it yet
  begun_at timestamptz not null,
  primary key (area_id, run_id, key),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);

grant select, insert, update, delete on calls_at_work to nexgile_agents;
alter table calls_at_work enable row level security;
alter table calls_at_work force row level security;
create policy one_area on calls_at_work
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

create function call_is_told() returns trigger language plpgsql as $$
begin
  delete from calls_at_work where area_id = new.area_id and run_id = new.run_id and event_key = new.key;
  return null;
end
$$;
create trigger run_events_call_told after insert on run_events for each row when (new.type = 'model.called') execute function call_is_told();

-- What a run has used: the same as before, but a call that was broken off is no error of its model.
create or replace function count_run_use(e run_events) returns void language plpgsql as $$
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
    -- one that was broken off with its run says nothing against its model
    if coalesce(said ->> 'failure', 'canceled') <> 'canceled' then wrong := 1; end if;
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
