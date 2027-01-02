-- 0292_rechecks: cases that are done already are looked at again by people, because the agent was wrong for a while (#2215). docs/agents/rechecks.md
--
-- A recheck has a name, why somebody began it, and the runs that were there then. Each of them is open until a person says what came of it.
create table rechecks (
  area_id text not null references areas (id),
  id uuid not null,                                -- of whoever asks: the same one twice is one recheck
  name text not null check (length(name) between 1 and 200),
  why text not null check (length(why) between 1 and 2000), -- what was wrong, and what to look at
  made_by text not null references people (id),
  made_at timestamptz not null,
  chosen jsonb not null check (jsonb_typeof(chosen) = 'object'), -- how the runs were chosen: the filter with its times as they were then, and never what was searched for
  runs int not null check (runs >= 1),             -- so many are in it, also those that not everybody may see
  revision int not null default 1 check (revision > 0), -- of each change of the recheck itself, and not of what people say of its runs
  ended_by text references people (id),
  ended_at timestamptz,
  ended_why text check (length(ended_why) between 1 and 2000), -- why runs are left open
  primary key (area_id, id),
  check ((ended_by is null) = (ended_at is null)),
  check (ended_why is null or ended_at is not null)
);
create index rechecks_newest_idx on rechecks (area_id, made_at desc, id desc);
create index rechecks_open_idx on rechecks (area_id, made_at) where ended_at is null;

create table recheck_runs (
  area_id text not null,
  recheck_id uuid not null,
  run_id text not null,
  place int not null check (place >= 1),           -- the oldest first
  outcome text check (outcome in ('fine', 'repaired', 'stays')), -- fine: nothing to do; repaired: put right; stays: it cannot be put right. Null: nobody has said it yet
  note bytea,                                      -- what was done, encrypted with the key of the case
  decided_by text references people (id),
  decided_at timestamptz,
  held_by text references people (id),             -- who has it before them now, so nobody else is given the same one
  held_until timestamptz,
  primary key (area_id, recheck_id, run_id),
  foreign key (area_id, recheck_id) references rechecks (area_id, id) on delete cascade,
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((outcome is null) = (decided_by is null)),
  check ((decided_by is null) = (decided_at is null)),
  check (note is null or outcome is not null),
  check ((held_by is null) = (held_until is null))
);
create unique index recheck_runs_place_idx on recheck_runs (area_id, recheck_id, place);
create index recheck_runs_open_idx on recheck_runs (area_id, recheck_id, place) where outcome is null;
create index recheck_runs_run_idx on recheck_runs (area_id, run_id);

grant select, insert, update on rechecks, recheck_runs to nexgile_agents;
do $$
declare
  named text;
begin
  foreach named in array array['rechecks', 'recheck_runs'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;
-- as for every table with something of a run (0257)
create policy who_sees_it on recheck_runs as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));

-- As in 0270_older_versions_delete_all, and what somebody wrote about a case in a recheck.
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
