-- 0347_letters_out: an agent answered a customer, the mail came back as undeliverable an hour later, and the case said done (#2215). So for some days after something went out its
-- system is asked whether it came back. What has arrived goes from here, what came back stays for the person who sees to it. docs/agents/came-back.md
create table letters_out (
  area_id text not null references areas (id),
  attempt_id text not null,                        -- the action with which it went out
  case_id text not null,
  run_id text not null,
  package text not null,
  workflow text not null,                          -- or the agent of a conversation, as in `runs`
  connection text not null,                        -- of the area
  place text not null,                             -- a digest: those with the same one are asked about in one call
  sent_at timestamptz not null,
  prints text[] not null default '{}',             -- digests with a key of the Runtime, of who got it
  look_at timestamptz,                             -- null: nobody looks any more
  not_asked text,                                  -- why nobody could look the last time. Null: somebody has, or nobody has tried yet
  state text not null default 'out' check (state in ('out', 'late', 'back')),
  why text check (why in ('no_address', 'full', 'too_large', 'refused', 'not_reached', 'other')),
  came_at timestamptz,                             -- when the system said so
  back_prints text[] not null default '{}',        -- digests of those whom it did not reach
  said bytea,                                      -- whom it did not reach and what the other side said, encrypted with the key of the case
  decision text check (decision in ('done', 'right')), -- done: somebody has seen to it. right: the address takes mail after all
  decided_by text,                                 -- null beside `right`: a later letter to the same address has arrived
  decided_at timestamptz,
  primary key (area_id, attempt_id),
  foreign key (area_id, run_id) references runs (area_id, id),
  foreign key (area_id, attempt_id) references action_attempts (area_id, id),
  check ((state = 'out') = (why is null)),
  check ((state = 'out') = (came_at is null)),
  check (state = 'back' or decision is null),
  check ((decision is null) = (decided_at is null)),
  check (decision is not null or decided_by is null)
);
create index letters_out_look_idx on letters_out (area_id, look_at) where look_at is not null;
create index letters_out_place_idx on letters_out (area_id, place, look_at) where look_at is not null;
create index letters_out_run_idx on letters_out (area_id, run_id);
create index letters_out_open_idx on letters_out (area_id, came_at, attempt_id) where state = 'back' and decision is null;
create index letters_out_over_idx on letters_out (area_id, decided_at, attempt_id) where decision is not null;
create index letters_out_back_idx on letters_out using gin (back_prints) where state = 'back' and why = 'no_address';

grant select, insert, update, delete on letters_out to nexgile_agents;
alter table letters_out enable row level security;
alter table letters_out force row level security;
create policy one_area on letters_out
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
-- as for every table with something of a run (0257)
create policy who_sees_it on letters_out as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));

-- As in 0337_promises_go_too, and whom a letter did not reach.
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
  -- and what they have written of a danger, with what somebody has noted beside it. That it was there, and who has looked after it, stays
  update danger_reports set said = null, note = null where area_id = p_area and run_id = any (p_runs) and (said is not null or note is not null);
  -- the sentence went to the person of the case. That another system keeps such promises is said for all cases, so that row stays without it
  delete from promises where area_id = p_area and run_id = any (p_runs) and state <> 'elsewhere';
  update promises set said = null, prints = '{}' where area_id = p_area and run_id = any (p_runs) and said is not null;
  -- whom the letter did not reach
  delete from letters_out where area_id = p_area and run_id = any (p_runs);
end
$$;
