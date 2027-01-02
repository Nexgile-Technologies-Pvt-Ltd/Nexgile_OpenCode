-- 0298_held_runs: an agent is stopped for some days, and its work goes on coming (#2215). A run keeps the release that it began with, so what waited at the stop went on with the
-- agent that somebody had stopped, after the repair too. And what ran out of time in those days ended without a word. docs/agents/stops.md#cases-that-wait

alter table stops
  -- Taken away for the release of today: what began before the end of the stop with one of these releases still waits at it, until it goes on with the release of today. Null: nothing does.
  add column old_releases text[],
  add constraint stops_old_releases_check check (old_releases is null or ended_at is not null),
  -- when the operators heard last that the time of cases is over soon that wait at it
  add column warned_at timestamptz;

-- an email about it
alter table notices drop constraint notices_kind_check;
alter table notices add constraint notices_kind_check
  check (kind in ('asked', 'remind', 'stand_in', 'answered', 'nobody', 'nobody_else', 'still_stopped', 'cases_end', 'not_done', 'changed', 'no_look', 'not_right', 'over'));

-- What a person has said about one run that waits at a stop, or that ended there because its time was over. It goes with the run.
create table held_runs (
  area_id text not null,
  stop_id text not null,                             -- no foreign key: one of the whole Runtime has no area to hold on to
  run_id text not null,                              -- the outermost run of the case
  release text not null check (release in ('same', 'today')),
  passes boolean not null,                           -- the stop holds it no longer. False: it waits on, with its whole time again
  by_id text not null,
  reason text not null,
  asked_at timestamptz not null,
  next_at timestamptz,                               -- when a program looks at it again. Null: it is done, or nobody can do it
  done_at timestamptz,
  as_run_id text,                                    -- the run that goes on with its work. Null: the run itself does
  problem text,                                      -- why it cannot go on so: a word of repeats.ts
  problem_step text,                                 -- the step that is another one in the release of today
  primary key (area_id, stop_id, run_id),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade,
  check (done_at is null or next_at is null)
);
create index held_runs_next_idx on held_runs (area_id, next_at) where next_at is not null;
create index held_runs_run_idx on held_runs (area_id, run_id);

grant select, insert, update, delete on held_runs to nexgile_agents;

alter table held_runs enable row level security;
alter table held_runs force row level security;
create policy one_area on held_runs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
create policy who_sees_it on held_runs as restrictive for select
  using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));

-- as in 0292, and what was said about a case at a stop goes with its data
create or replace function forget_rest_of_runs(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
declare
  talks text[];
begin
  delete from worker_calls where area_id = p_area and run_id = any (p_runs);
  update runs set passed_on = null where area_id = p_area and id = any (p_runs) and passed_on is not null;
  delete from event_messages where area_id = p_area and id = any (array(select message_id from event_arrivals where area_id = p_area and run_id = any (p_runs) and message_id is not null));
  update event_arrivals set event_id = null where area_id = p_area and run_id = any (p_runs) and event_id is not null;
  delete from asked_back where area_id = p_area and run_id = any (p_runs);
  delete from a2a_waits where area_id = p_area and run_id = any (p_runs);
  delete from a2a_talks where area_id = p_area and run_id = any (p_runs);
  select coalesce(array_agg(distinct conversation_id), '{}') into talks from a2a_tasks where area_id = p_area and run_id = any (p_runs) and conversation_id is not null;
  delete from a2a_tasks where area_id = p_area and run_id = any (p_runs);
  -- a conversation goes on without its oldest messages
  delete from a2a_contexts c where area_id = p_area and conversation_id = any (talks) and not exists (select 1 from a2a_tasks t where t.area_id = p_area and t.conversation_id = c.conversation_id);
  delete from connection_waits where area_id = p_area and run_id = any (p_runs);
  delete from page_waits where area_id = p_area and run_id = any (p_runs);
  update source_answers set note = null where area_id = p_area and run_id = any (p_runs) and note is not null;
  delete from leaving_results where area_id = p_area and run_id = any (p_runs);
  delete from read_pages where area_id = p_area and run_id = any (p_runs);
  delete from page_pieces where area_id = p_area and run_id = any (p_runs);
  delete from file_links where area_id = p_area and run_id = any (p_runs);
  delete from schedule_calls where area_id = p_area and run_id = any (p_runs);
  delete from computers where area_id = p_area and run_id = any (p_runs);
  delete from workbenches where area_id = p_area and run_id = any (p_runs);
  -- a judgement about a whole conversation goes when one of its messages does: its words can speak of every one
  delete from quality_pieces where area_id = p_area and (run_id = any (p_runs)
    or conversation_id = any (array(select k.id from conversations k join runs r on r.area_id = k.area_id and r.case_id = k.case_id where k.area_id = p_area and r.id = any (p_runs))));
  perform 1 from conversations where area_id = p_area and id = any (array(select conversation_id from conversation_turns where area_id = p_area and run_id = any (p_runs))) order by id for update;
  delete from conversation_turns where area_id = p_area and run_id = any (p_runs);
  delete from conversation_sheets where area_id = p_area and run_id = any (p_runs);
  update conversations set title = null where area_id = p_area and case_id = any (array(select case_id from runs where area_id = p_area and id = any (p_runs))) and first_run_id = any (p_runs) and title_by = 'program' and title is not null;
  -- when that was the last thing that anybody could read of it, the conversation goes too
  delete from conversations c using cases k where c.area_id = p_area and c.case_id = any (array(select case_id from runs where area_id = p_area and id = any (p_runs))) and k.area_id = p_area and k.id = c.case_id and k.data_key_destroyed_at is not null;
  delete from quality_runs where area_id = p_area and run_id = any (p_runs);
  delete from run_marks where area_id = p_area and run_id = any (p_runs);
  -- that somebody has looked at it again, and what came of that, says nothing about a person of the case. What they wrote can
  update recheck_runs set note = null where area_id = p_area and run_id = any (p_runs) and note is not null;
  -- why somebody let it go on at a stop can speak of its person
  delete from held_runs where area_id = p_area and run_id = any (p_runs);
  delete from quality_round_works where area_id = p_area and run_id = any (p_runs);
  delete from case_tests where area_id = p_area and run_id = any (p_runs) and state <> 'sent';
  update case_tests set body = null where area_id = p_area and run_id = any (p_runs) and body is not null;
  -- of a set of cases: the test of this one will never be there
  update case_set_runs r set state = 'left_out', reason = 'deleted', test_id = null, says = null, touched = '{}', asks = false
    where r.area_id = p_area and r.run_id = any (p_runs) and (r.state = 'waits' or (r.state = 'made' and not exists (select 1 from case_tests t where t.area_id = p_area and t.id = r.test_id)));
  update class_marks set mark = 'deleted ' || gen_random_uuid() where area_id = p_area and case_id = any (array(select case_id from runs where area_id = p_area and id = any (p_runs))) and run_id = any (p_runs);
  update class_changes set reason = '[deleted]', note = case when note is null then null else '[deleted]' end where area_id = p_area and case_id = any (array(select case_id from runs where area_id = p_area and id = any (p_runs))) and run_id = any (p_runs);
end
$$;
