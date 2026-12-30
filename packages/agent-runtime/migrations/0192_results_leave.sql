-- 0192_results_leave: what the terms of a system do not allow to keep leaves the record after the run (APP-1, #2146). docs/agents/ready-connections.md#what-may-not-be-kept
--
-- A row says that something has to go, and goes itself once that is gone. `leaves` of `action.done` names the system whose terms say so. The job
-- of the record (`src/record/leaving.ts`) then takes the answer away, and what the steps have copied from it. The chain of the run holds as before.

create table leaving_results (
  area_id text not null,
  run_id text not null,
  what text not null check (what in ('answer', 'output', 'bytes')), -- an answer of a system; its copies in the result of the run; what is left of it in the object store
  number int not null check (number >= 0),         -- of `action.done` in the record of the run; 0: not of one answer alone
  look_at timestamptz not null,                    -- when the job looks at it next
  about jsonb not null default 'null',             -- output: the places in it. bytes: the names of the objects
  primary key (area_id, run_id, what, number),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index leaving_results_look_idx on leaving_results (area_id, look_at);

grant select, insert, update, delete on leaving_results to nexgile_agents;
alter table leaving_results enable row level security;
alter table leaving_results force row level security;
create policy one_area on leaving_results
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- In the transaction that adds the event, so that nothing is forgotten when the program is killed.
create function note_leaving() returns trigger language plpgsql as $$
begin
  insert into leaving_results (area_id, run_id, what, number, look_at) values (new.area_id, new.run_id, 'answer', new.number, new.at) on conflict do nothing;
  return null;
end
$$;
create trigger run_events_leaving after insert on run_events for each row when (new.type = 'action.done' and new.v >= 6 and jsonb_typeof(new.details -> 'leaves') is distinct from 'null') execute function note_leaving();

-- This value of a step left the record, or a part of it, and has null in its place. A repeat of the run cannot take over such a result.
alter table run_steps add column input_left_at timestamptz, add column output_left_at timestamptz;

-- These values leave the record of runs that belong together. `p_events`: { run: [numbers] }. `p_steps`: [{ run, key, attempt, isLeft, input?, output? }],
-- and `p_values`: [{ run, input?, output? }] with what stands there from now on, as { json, digest, size }. Gives the names of the objects that nobody
-- needs any more, below the folder of the area. Null: one of the runs is not over, or has to stay for a legal case, and nothing was changed.
-- What a person decided, what the run was asked for and what it has changed outside never leaves: the function takes no such event.
create function let_results_leave(p_runs text[], p_events jsonb, p_steps jsonb, p_values jsonb) returns text[] language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a text := area_of_transaction();
  gone text[];
  was text[];
begin
  perform 1 from runs where area_id = a and id = any (p_runs) order by id for update;
  perform 1 from cases where area_id = a and id = any (array(select case_id from runs where area_id = a and id = any (p_runs))) order by id for update;
  if exists (select 1 from runs where area_id = a and id = any (p_runs) and (ended_at is null or case_is_held(a, case_id)))
    or exists (select 1 from action_attempts where area_id = a and run_id = any (p_runs) and ended_at is null)
    -- somebody repeats one of them since the program has looked, and takes over what its steps gave
    or exists (select 1 from runs where area_id = a and repeats_run_id = any (p_runs) and id <> all (p_runs)) then
    return null;
  end if;
  if not exists (select 1 from leaving_results where area_id = a and run_id = any (p_runs) and what in ('answer', 'output'))
    or exists (select 1 from jsonb_object_keys(p_events) run where run <> all (p_runs))
    or exists (select 1 from jsonb_array_elements(p_steps || p_values) one where one ->> 'run' <> all (p_runs)) then
    raise exception 'nothing of these runs has to leave the record' using errcode = '42501';
  end if;
  if exists (
    select 1 from jsonb_each(p_events) one cross join lateral jsonb_array_elements_text(one.value) n
      join run_events e on e.area_id = a and e.run_id = one.key and e.number = n::int join runs r on r.area_id = a and r.id = e.run_id
    where not (e.type in ('step.finished', 'rule.decided', 'helper.asked', 'answer.scored', 'plan.made', 'plan.ended', 'job.asked', 'sentences.checked', 'sources.compared', 'code.asked', 'code.ended', 'model.thought', 'content.checked')
      or (e.type = 'action.done' and e.v >= 6)
      or (e.type = 'action.asked' and e.details #>> '{tool,kind}' = 'read')
      -- of a run that another one has started, nobody outside has seen what went in and what came out
      or (e.type in ('run.started', 'run.finished') and r.parent_run_id is not null)
      or (e.type = 'run.finished' and exists (select 1 from leaving_results l where l.area_id = a and l.run_id = r.id and l.what = 'output')))
  ) then
    raise exception 'this stays in the record' using errcode = '42501';
  end if;

  select coalesce(array_agg('runs/' || e.run_id || '/private-' || encode(substr(e.private, 2, 32), 'hex')), '{}') into gone
    from jsonb_each(p_events) one cross join lateral jsonb_array_elements_text(one.value) n join run_events e on e.area_id = a and e.run_id = one.key and e.number = n::int
    where e.private is not null and get_byte(e.private, 0) = 1;
  update run_events e set private = '\x02'::bytea || sha256(e.private)
    from (select one.key as run, n::int as number from jsonb_each(p_events) one cross join lateral jsonb_array_elements_text(one.value) n) these
    where e.area_id = a and e.run_id = these.run and e.number = these.number and e.private is not null and get_byte(e.private, 0) <> 2;

  -- the large values that stood there until now, and that may stand somewhere else in the same run too
  select coalesce(array_agg(distinct s.run_id || '/' || d), '{}') into was from jsonb_array_elements(p_steps) one
    join run_steps s on s.area_id = a and s.run_id = one ->> 'run' and s.key = one ->> 'key' and s.attempt = (one ->> 'attempt')::int
    cross join lateral unnest(array[case when one ? 'input' then s.input_digest end, case when one ? 'output' then s.output_digest end]) d where d is not null;
  select was || coalesce(array_agg(distinct r.id || '/' || d), '{}') into was from jsonb_array_elements(p_values) one join runs r on r.area_id = a and r.id = one ->> 'run'
    cross join lateral unnest(array[case when one ? 'input' then r.input_digest end, case when one ? 'output' then r.output_digest end]) d where d is not null;
  update run_steps s set
      input = case when one ? 'input' then (one #>> '{input,json}')::jsonb else s.input end, input_digest = case when one ? 'input' then one #>> '{input,digest}' else s.input_digest end,
      input_size = case when one ? 'input' then (one #>> '{input,size}')::bigint else s.input_size end,
      output = case when one ? 'output' then (one #>> '{output,json}')::jsonb else s.output end, output_digest = case when one ? 'output' then one #>> '{output,digest}' else s.output_digest end,
      output_size = case when one ? 'output' then (one #>> '{output,size}')::bigint else s.output_size end,
      input_left_at = case when one ? 'input' then coalesce(s.input_left_at, now()) else s.input_left_at end, output_left_at = case when one ? 'output' then coalesce(s.output_left_at, now()) else s.output_left_at end
    from jsonb_array_elements(p_steps) one where s.area_id = a and s.run_id = one ->> 'run' and s.key = one ->> 'key' and s.attempt = (one ->> 'attempt')::int;
  update runs r set
      input = case when one ? 'input' then (one #>> '{input,json}')::jsonb else r.input end, input_digest = case when one ? 'input' then one #>> '{input,digest}' else r.input_digest end,
      input_size = case when one ? 'input' then (one #>> '{input,size}')::bigint else r.input_size end,
      output = case when one ? 'output' then (one #>> '{output,json}')::jsonb else r.output end, output_digest = case when one ? 'output' then one #>> '{output,digest}' else r.output_digest end,
      output_size = case when one ? 'output' then (one #>> '{output,size}')::bigint else r.output_size end
    from jsonb_array_elements(p_values) one where r.area_id = a and r.id = one ->> 'run';
  return gone || array(
    select 'runs/' || o from unnest(was) o cross join lateral (select split_part(o, '/', 1) as run, split_part(o, '/', 2) as digest) one
    where not exists (select 1 from run_steps where area_id = a and run_id = run and digest in (input_digest, output_digest))
      and not exists (select 1 from runs where area_id = a and id = run and digest in (input_digest, output_digest))
      and not exists (select 1 from action_attempts where area_id = a and run_id = run and digest in (input_digest, output_digest))
      and not exists (select 1 from approvals where area_id = a and run_id = run and request_digest = digest)
      and not exists (select 1 from questions where area_id = a and run_id = run and digest in (request_digest, answer_digest)));
end
$$;
revoke all on function let_results_leave(text[], jsonb, jsonb, jsonb) from public;
grant execute on function let_results_leave(text[], jsonb, jsonb, jsonb) to nexgile_agents;

-- As in 0149_files_of_area: that something left a record after the end of its run holds the deletion of the record back as little as a deleted file.
create or replace function record_may_go(p_area text, p_run text, p_before timestamptz) returns boolean language sql stable cost 10000 set search_path = public, pg_temp as $$
  select not case_is_held(p_area, (select case_id from runs where area_id = p_area and id = p_run)) and exists (
    select 1
    from (select number, digest from run_events where area_id = p_area and run_id = p_run order by number desc limit 1) last,
      (select event_number, event_digest, list_number from record_list_runs where area_id = p_area and run_id = p_run order by event_number desc, list_number desc limit 1) line
    where line.event_number = last.number and line.event_digest = last.digest
      -- a line that somebody added to a list after it was signed is no line of it
      and (select count(*) from record_list_runs l where l.area_id = p_area and l.list_number = line.list_number)
        = (select run_count from record_lists where area_id = p_area and number = line.list_number)
      and not exists (select 1 from run_events e where e.area_id = p_area and e.run_id = p_run and e.type not in ('file.deleted', 'results.left') and coalesce(e.stored_at, e.at) >= p_before)
      -- over, and no person let a step go again since
      and (select e.type from run_events e where e.area_id = p_area and e.run_id = p_run and e.type in ('run.finished', 'step.retried') order by e.number desc limit 1) = 'run.finished'
  )
$$;
