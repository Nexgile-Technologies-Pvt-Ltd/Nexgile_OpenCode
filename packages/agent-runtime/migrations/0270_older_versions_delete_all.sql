-- 0270_older_versions_delete_all: what a case leaves behind goes also when an older version of the program deletes it (#2215). Somebody steps back to that version, and then a
-- person asks for their data to be deleted. The older program calls `forget_case` and then empties the tables that it knows, one by one, so the text of a page stayed in a table that
-- only the newer one knows. From now on the functions of the database do it, whoever calls them. docs/agents/database.md

-- Everything that runs leave outside of what `forget_run_rows` empties. A new table with a word of a case gets a line here. The caller holds the runs and their case.
create function forget_rest_of_runs(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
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
revoke all on function forget_rest_of_runs(text, text[]) from public;

-- As in 0149_files_of_area, and the rest.
create or replace function forget_case(p_case text) returns text[] language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a text := area_of_transaction();
  found_runs text[];
begin
  -- the runs before their case, as everywhere; a new run of the case waits here, and then finds that the case is gone
  perform 1 from runs where area_id = a and case_id = p_case order by id for update;
  perform 1 from cases where area_id = a and id = p_case for update;
  select coalesce(array_agg(id order by id), '{}') into found_runs from runs where area_id = a and case_id = p_case;
  if exists (select 1 from runs where area_id = a and case_id = p_case and ended_at is null)
    or exists (select 1 from action_attempts where area_id = a and run_id = any (found_runs) and ended_at is null) or case_is_held(a, p_case) then
    return null;
  end if;
  update cases set data_key = null, data_key_destroyed_at = coalesce(data_key_destroyed_at, now()), key = 'deleted ' || id where area_id = a and id = p_case;
  delete from hidden_values where area_id = a and case_id = p_case;
  perform forget_run_rows(a, found_runs);
  perform forget_rest_of_runs(a, found_runs);
  delete from kept_changes where area_id = a and run_id = any (found_runs);
  delete from kept_values where area_id = a and try_case = p_case;
  return found_runs;
end
$$;
create or replace function forget_runs(p_case text, p_runs text[]) returns text[] language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a text := area_of_transaction();
  found_runs text[];
begin
  perform 1 from runs where area_id = a and case_id = p_case and id = any (p_runs) order by id for update;
  perform 1 from cases where area_id = a and id = p_case for update;
  select coalesce(array_agg(id order by id), '{}') into found_runs from runs where area_id = a and case_id = p_case and id = any (p_runs);
  if exists (select 1 from runs where area_id = a and id = any (found_runs) and ended_at is null)
    or exists (select 1 from action_attempts where area_id = a and run_id = any (found_runs) and ended_at is null) or case_is_held(a, p_case) then
    return null;
  end if;
  perform forget_run_rows(a, found_runs);
  perform forget_rest_of_runs(a, found_runs);
  update run_events set private = '\x02'::bytea || sha256(private) where area_id = a and run_id = any (found_runs) and private is not null and get_byte(private, 0) <> 2;
  return found_runs;
end
$$;
create or replace function delete_run_records(p_runs text[]) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a text := area_of_transaction();
  days int := record_days(a);
begin
  if days is null then
    raise exception 'this area keeps its records' using errcode = '42501';
  end if;
  perform 1 from runs where area_id = a and id = any (p_runs) for update;
  -- whoever puts a hold on a case takes this row too: it is either seen here, or comes after the deletion
  perform 1 from cases where area_id = a and id in (select case_id from runs where area_id = a and id = any (p_runs)) order by id for update;
  if (select count(*) from runs where area_id = a and id = any (p_runs) and record_deleted_by is null and ended_at is not null
      -- by the clock of the database, and in hours: a day of the calendar can have 23 or 25 of them
      and record_may_go(a, id, now() - days * interval '24 hours')) <> cardinality(p_runs) then
    raise exception 'a record goes only after its time, and once it is on a signed list' using errcode = '42501';
  end if;
  if exists (select 1 from action_attempts where area_id = a and run_id = any (p_runs) and ended_at is null) then
    raise exception 'an action of the run has no end yet' using errcode = '42501';
  end if;

  delete from notices n where n.area_id = a and (
    (n.about = 'approval' and n.about_id in (select id from approvals where area_id = a and run_id = any (p_runs)))
    or (n.about = 'question' and n.about_id in (select id from questions where area_id = a and run_id = any (p_runs))));
  delete from question_files f using questions q where f.area_id = a and q.area_id = a and q.id = f.question_id and q.run_id = any (p_runs);
  delete from decisions d where d.area_id = a and (
    d.approval_id in (select id from approvals where area_id = a and run_id = any (p_runs))
    or d.question_id in (select id from questions where area_id = a and run_id = any (p_runs)));
  delete from questions where area_id = a and run_id = any (p_runs);
  delete from approvals where area_id = a and run_id = any (p_runs);
  perform empty_run_values(a, p_runs);
  delete from observations where area_id = a and run_id = any (p_runs);
  delete from run_steps where area_id = a and run_id = any (p_runs);
  delete from run_events where area_id = a and run_id = any (p_runs);
  update runs set cleanup_due = 'record' where area_id = a and id = any (p_runs);

  -- The data of a case goes with its last run. Its key stays as long as it holds back a second start of the same work.
  -- First the lock, and then the look: a new run of the case is either seen here, or comes after it.
  perform 1 from cases where area_id = a and id in (select case_id from runs where area_id = a and id = any (p_runs)) order by id for update;
  update cases c set data_key = null, data_key_destroyed_at = coalesce(data_key_destroyed_at, now())
    where c.area_id = a and c.id in (select case_id from runs where area_id = a and id = any (p_runs))
      and not exists (select 1 from runs r where r.area_id = a and r.case_id = c.id and r.id <> all (p_runs) and r.record_deleted_by is null);
  delete from hidden_values h using cases c
    where h.area_id = a and c.area_id = a and c.id = h.case_id and c.data_key_destroyed_at is not null and c.id in (select case_id from runs where area_id = a and id = any (p_runs));
  perform forget_rest_of_runs(a, p_runs);
  delete from kept_changes where area_id = a and run_id = any (p_runs);
  delete from case_set_runs where area_id = a and run_id = any (p_runs);
  delete from case_tests where area_id = a and run_id = any (p_runs);
  delete from class_changes where area_id = a and case_id = any (array(select case_id from runs where area_id = a and id = any (p_runs))) and run_id = any (p_runs);
  delete from class_marks where area_id = a and case_id = any (array(select case_id from runs where area_id = a and id = any (p_runs))) and run_id = any (p_runs);
end
$$;

-- What was read on the pages of a file goes together with its name and its key, whichever of the many ways it is deleted in.
create function forget_pages_of_file() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  delete from read_pages where area_id = new.area_id and file_id = new.id;
  delete from page_pieces where area_id = new.area_id and file_id = new.id;
  return null;
end
$$;
create trigger file_pages_gone after update of state on files for each row when (new.state = 'gone' and old.state <> 'gone') execute function forget_pages_of_file();
create trigger file_pages_gone after update of state on question_files for each row when (new.state = 'gone' and old.state <> 'gone') execute function forget_pages_of_file();
