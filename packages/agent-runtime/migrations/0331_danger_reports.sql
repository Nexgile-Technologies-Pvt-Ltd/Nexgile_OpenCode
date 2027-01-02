-- 0331_danger_reports: "the lamp has burnt my daughter's hand" stood in the middle of a letter about a return, an agent sent a voucher, and the next ten lamps went out (#2215). So each
-- letter that comes in is read for such a sentence, and a person has it at once. docs/agents/danger-in-a-letter.md

create table danger_reports (
  area_id text not null references areas (id),
  id uuid not null,
  kinds text[] not null check (cardinality(kinds) > 0 and kinds <@ array['hurt', 'gas', 'fire', 'shock', 'could']), -- the worst in front. could: nothing has happened yet
  came_at timestamptz not null,                    -- when the letter came, as its system says, or when it was read here
  came_by text not null check (came_by in ('email', 'page')),
  sender text,                                     -- a digest with a key of the Runtime, of whoever has written it. Null: the letter does not say
  words text not null,                             -- the same of its sentences: one letter that two cases read is one
  case_id text not null,
  run_id text not null,                            -- the first one that was given the letter
  said bytea,                                      -- the sentences and the sender, encrypted with the key of the case. Null: the data of the case is deleted
  state text not null default 'open' check (state in ('open', 'looked_after', 'done', 'none')), -- none: a person says that nobody is in danger
  note bytea,                                      -- what whoever looks after it has done, encrypted in the same way
  decided_by text,
  decided_at timestamptz,
  found_at timestamptz not null,
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((state = 'open') = (decided_by is null)),
  check ((decided_by is null) = (decided_at is null)),
  check (note is null or state in ('looked_after', 'done'))
);
create index danger_reports_words_idx on danger_reports (area_id, words);
create index danger_reports_state_idx on danger_reports (area_id, state, came_at, id);
create index danger_reports_run_idx on danger_reports (area_id, run_id);
create index danger_reports_case_idx on danger_reports (area_id, case_id);

-- Which work has such a letter before it: what it does goes out only when a person has said yes.
create table danger_places (
  area_id text not null,
  report uuid not null,
  run_id text not null,
  case_id text not null,
  read_in text not null default '',                -- the answer of a system in which the letter stood. Empty: the run began with it, or it was said in a conversation
  names text[],                                    -- where letters of others stood beside it: digests of whoever wrote it, and of its numbers. Null: nothing else stood there, and whatever rests on it is about it
  others text[],                                   -- the same of those others. What names one of them, and nothing of this one, is not about it
  primary key (area_id, report, run_id, read_in),
  check ((names is null) = (others is null)),
  foreign key (area_id, report) references danger_reports (area_id, id) on delete cascade,
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index danger_places_run_idx on danger_places (area_id, run_id);
create index danger_places_case_idx on danger_places (area_id, case_id);

-- Packages whose letters are not read for it, because their work is about such things: whoever takes in claims after accidents has one in every letter.
create table danger_not_read (
  area_id text not null references areas (id),
  package text not null,
  reason text not null check (length(reason) between 1 and 2000),
  by_person text not null,
  at timestamptz not null,
  primary key (area_id, package)
);

grant select, insert, update, delete on danger_reports, danger_places, danger_not_read to nexgile_agents;
alter table danger_reports enable row level security;
alter table danger_reports force row level security;
create policy one_area on danger_reports
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table danger_places enable row level security;
alter table danger_places force row level security;
create policy one_area on danger_places
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table danger_not_read enable row level security;
alter table danger_not_read force row level security;
create policy one_area on danger_not_read
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
-- as for every table with something of a run (0257)
create policy who_sees_it on danger_reports as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));
create policy who_sees_it on danger_places as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));

-- As in 0330_person_asks, and what somebody has written of a danger.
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
end
$$;
