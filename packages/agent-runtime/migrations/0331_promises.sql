-- 0331_promises: an agent wrote "a colleague will call you on Friday", its run ended, and on Friday only the customer knew of it (#2215). So what goes out is read for such a sentence, and
-- a person sees those of which nothing was done since. docs/agents/promises.md
create table promises (
  area_id text not null references areas (id),
  id uuid not null,
  what text not null check (what in ('answer', 'money', 'send', 'do')),
  made_at timestamptz not null,                    -- when it went out
  due_on date not null,                            -- by then it has to be done, where the area is
  says_day boolean not null,                       -- false: "we will get back to you", and the day is one that the Runtime has chosen
  case_id text not null,
  run_id text not null,
  package text not null,
  workflow text not null,                          -- or the agent of a conversation, as in `runs`
  attempt_id text,                                 -- the action with which it went out: what has failed has promised nothing. Null: it is the answer of a conversation
  prints text[] not null default '{}',             -- digests with a key of the Runtime, of who got it
  planned_by text,                                 -- an action in the same case with which somebody has it, or with which it was kept. One that failed is none
  said bytea,                                      -- the sentence, encrypted with the key of the case. Null: the data of the case is deleted
  state text not null default 'open' check (state in ('open', 'kept', 'none', 'elsewhere')), -- elsewhere: another system sees to it, and to all of this kind from this workflow
  decided_by text,
  decided_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  foreign key (area_id, attempt_id) references action_attempts (area_id, id),
  foreign key (area_id, planned_by) references action_attempts (area_id, id),
  check ((state = 'open') = (decided_by is null)),
  check ((decided_by is null) = (decided_at is null)),
  check (said is not null or state = 'elsewhere')
);
create index promises_open_idx on promises (area_id, due_on, id) where state = 'open';
create index promises_case_idx on promises (area_id, case_id);
create index promises_run_idx on promises (area_id, run_id);
create index promises_over_idx on promises (area_id, decided_at, id) where state <> 'open';
create index promises_attempt_idx on promises (area_id, attempt_id) where attempt_id is not null;
create index promises_planned_idx on promises (area_id, planned_by) where planned_by is not null;
create index promises_elsewhere_idx on promises (area_id, package, workflow, what) where state = 'elsewhere';

grant select, insert, update, delete on promises to nexgile_agents;
alter table promises enable row level security;
alter table promises force row level security;
create policy one_area on promises
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
-- as for every table with something of a run (0257)
create policy who_sees_it on promises as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));

-- As in 0330_person_asks, and what was promised in the case.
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
  delete from files_met where area_id = p_area and run_id = any (p_runs);
  delete from quality_round_works where area_id = p_area and run_id = any (p_runs);
  delete from case_tests where area_id = p_area and run_id = any (p_runs) and state <> 'sent';
  update case_tests set body = null where area_id = p_area and run_id = any (p_runs) and body is not null;
  -- of a set of cases: the test of this one will never be there
  update case_set_runs r set state = 'left_out', reason = 'deleted', test_id = null, says = null, touched = '{}', asks = false
    where r.area_id = p_area and r.run_id = any (p_runs) and (r.state = 'waits' or (r.state = 'made' and not exists (select 1 from case_tests t where t.area_id = p_area and t.id = r.test_id)));
  update class_marks set mark = 'deleted ' || gen_random_uuid() where area_id = p_area and case_id = any (array(select case_id from runs where area_id = p_area and id = any (p_runs))) and run_id = any (p_runs);
  update class_changes set reason = '[deleted]', note = case when note is null then null else '[deleted]' end where area_id = p_area and case_id = any (array(select case_id from runs where area_id = p_area and id = any (p_runs))) and run_id = any (p_runs);
  -- whom it was about: an id, and a digest that anybody can make of an address. What a run left behind is decided by nobody any more
  update approvals set never_by = null where area_id = p_area and run_id = any (p_runs) and never_by is not null;
  update questions set never_by = null where area_id = p_area and run_id = any (p_runs) and never_by is not null;
  -- what the person of the case may have asked about their data, in their own words. That something was asked, and on which day, stays
  update person_asks set said = null where area_id = p_area and run_id = any (p_runs) and said is not null;
  -- the sentence went to the person of the case. That another system keeps such promises is said for all cases, so that row stays without it
  delete from promises where area_id = p_area and run_id = any (p_runs) and state <> 'elsewhere';
  update promises set said = null, prints = '{}' where area_id = p_area and run_id = any (p_runs) and said is not null;
end
$$;
