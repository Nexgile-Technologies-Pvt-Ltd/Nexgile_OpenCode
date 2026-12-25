-- 0032_record_guard: the deletion of old records trusts only what the program cannot change afterwards (RTM-8, #1448, #1447).
--
-- Before, `delete_run_records` looked at columns that the program may write: the days in the settings of the area, when a run
-- ended, and how many of its events are on a list. So an error in the program, or its stolen login, could delete any event.
-- Now it looks at rows that the program may add and never change: the events, the lines of the signed lists, and what the
-- record of the area says about the days.

-- When the database took the event, by its own clock. `at` is what the program says, so it can be any time. An event from before this
-- migration has none, and there `at` counts.
alter table run_events add column stored_at timestamptz;
alter table area_events add column stored_at timestamptz;

create function set_stored_at() returns trigger language plpgsql as $$
begin
  -- not now(): that is when the transaction began, and somebody can keep one open for a week
  new.stored_at := clock_timestamp();
  return new;
end
$$;
create trigger run_events_stored before insert on run_events for each row execute function set_stored_at();
create trigger area_events_stored before insert on area_events for each row execute function set_stored_at();

-- How many days the records of an area stay. Null: for ever. The program writes `records.days_set` into the record of the area when
-- its settings say something else than before. A shorter time holds one week after that, and a longer one at once: a slip of the pen in the
-- settings, or somebody with the login of the program, has to stand in the record for a week before anything goes.
create function record_days(p_area text) returns int language sql stable set search_path = public, pg_temp as $$
  with held as (
    -- everything that held at some moment of the last week
    select (details ->> 'days')::int as days from area_events where area_id = p_area and type = 'records.days_set' and stored_at > now() - interval '168 hours'
    union all
    (select (details ->> 'days')::int from area_events where area_id = p_area and type = 'records.days_set' and stored_at <= now() - interval '168 hours' order by number desc limit 1)
  )
  select case when bool_and(days is not null) then greatest(max(days), 1) end from held
    where exists (select 1 from area_events where area_id = p_area and type = 'records.days_set' and stored_at <= now() - interval '168 hours')
$$;

-- Whether all that a run did was stored before `p_before`, the run is over, and its last event is on a signed list. What this cannot see
-- is whether the signature of the list is right: the key for that is not in this database. The check of the record sees it.
create function record_may_go(p_area text, p_run text, p_before timestamptz) returns boolean language sql stable cost 10000 set search_path = public, pg_temp as $$
  select exists (
    select 1
    from (select number, digest from run_events where area_id = p_area and run_id = p_run order by number desc limit 1) last,
      (select event_number, event_digest, list_number from record_list_runs where area_id = p_area and run_id = p_run order by event_number desc, list_number desc limit 1) line
    where line.event_number = last.number and line.event_digest = last.digest
      -- a line that somebody added to a list after it was signed is no line of it
      and (select count(*) from record_list_runs l where l.area_id = p_area and l.list_number = line.list_number)
        = (select run_count from record_lists where area_id = p_area and number = line.list_number)
      and not exists (select 1 from run_events e where e.area_id = p_area and e.run_id = p_run and coalesce(e.stored_at, e.at) >= p_before)
      -- over, and no person let a step go again since
      and (select e.type from run_events e where e.area_id = p_area and e.run_id = p_run and e.type in ('run.finished', 'step.retried') order by e.number desc limit 1) = 'run.finished'
  )
$$;

-- As in 0009, with other conditions.
create or replace function delete_run_records(p_runs text[]) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a text := area_of_transaction();
  days int := record_days(a);
begin
  if days is null then
    raise exception 'this area keeps its records' using errcode = '42501';
  end if;
  perform 1 from runs where area_id = a and id = any (p_runs) for update;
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
end
$$;

revoke all on function set_stored_at(), record_days(text), record_may_go(text, text, timestamptz) from public;
grant execute on function record_days(text), record_may_go(text, text, timestamptz) to nexgile_agents;
