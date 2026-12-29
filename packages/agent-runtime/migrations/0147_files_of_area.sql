-- 0147_files_of_area: a page with all files of an area, how long they are kept, and a hold on a case that stops every deletion (FIL-7, #2028). docs/agents/files.md

-- For the list. A name in small letters, as it is searched, compared byte by byte: so PostgreSQL finds it in the index alone. A trigger writes it, and
-- not the program: an older one beside this one knows nothing of it.
alter table files add column search_name text collate "C";
alter table question_files add column search_name text collate "C";
-- What the checks of the content found in it when an agent read it, by kind and never a value: '{email,iban}'. Null: nothing, or nobody has read it.
alter table files add column personal text[];
alter table question_files add column personal text[];
-- As in `files`. gone: only its bytes are left, and they go next
alter table question_files add column state text not null default 'ready' check (state in ('ready', 'gone'));
grant update (state, personal) on question_files to nexgile_agents;
-- For so many days after the end of a case, the package wants its files to be kept. Null: it says nothing.
alter table releases add column keep_files_days int check (keep_files_days > 0);

create function note_file_name() returns trigger language plpgsql as $$
begin
  -- a Mac writes "ü" as two signs, and other machines as one
  new.search_name := lower(case when getdatabaseencoding() = 'UTF8' then normalize(new.name, nfc) else new.name end);
  return new;
end
$$;
create trigger file_named before insert or update of name on files for each row execute function note_file_name();
create trigger file_named before insert or update of name on question_files for each row execute function note_file_name();
select set_config('agent_runtime.area_id', '*', true);
update files set name = name;
update question_files set name = name;

-- Whether nothing of this case may be deleted: 0124_memory_seen has the holds.
create function case_is_held(p_area text, p_case text) returns boolean language sql stable set search_path = public, pg_temp as $$
  select exists (select 1 from legal_holds where area_id = p_area and kind = 'case' and target = p_case and ended_at is null)
$$;

-- As in 0094_conversation_summaries. Null also when the case is held: an older program then says that it is not over, and deletes nothing.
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
  update run_events set private = '\x02'::bytea || sha256(private) where area_id = a and run_id = any (found_runs) and private is not null and get_byte(private, 0) <> 2;
  return found_runs;
end
$$;

-- As in 0032_record_guard, without the cases that are held.
create or replace function record_may_go(p_area text, p_run text, p_before timestamptz) returns boolean language sql stable cost 10000 set search_path = public, pg_temp as $$
  select not case_is_held(p_area, (select case_id from runs where area_id = p_area and id = p_run)) and exists (
    select 1
    from (select number, digest from run_events where area_id = p_area and run_id = p_run order by number desc limit 1) last,
      (select event_number, event_digest, list_number from record_list_runs where area_id = p_area and run_id = p_run order by event_number desc, list_number desc limit 1) line
    where line.event_number = last.number and line.event_digest = last.digest
      -- a line that somebody added to a list after it was signed is no line of it
      and (select count(*) from record_list_runs l where l.area_id = p_area and l.list_number = line.list_number)
        = (select run_count from record_lists where area_id = p_area and number = line.list_number)
      -- that a file was deleted long after the end of the run holds nothing back: the record of the area says it too, and stays
      and not exists (select 1 from run_events e where e.area_id = p_area and e.run_id = p_run and e.type <> 'file.deleted' and coalesce(e.stored_at, e.at) >= p_before)
      -- over, and no person let a step go again since
      and (select e.type from run_events e where e.area_id = p_area and e.run_id = p_run and e.type in ('run.finished', 'step.retried') order by e.number desc limit 1) = 'run.finished'
  )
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
end
$$;

-- Whatever a program has in mind: no file of a case that is held goes, and none of its bytes.
create function keep_held_files() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  of_case text;
begin
  if old.state <> 'gone' and (tg_op = 'DELETE' or new.state = 'gone') then
    if tg_table_name = 'files' then
      of_case := old.case_id;
    else
      select r.case_id into of_case from questions q join runs r on r.area_id = q.area_id and r.id = q.run_id where q.area_id = old.area_id and q.id = old.question_id;
    end if;
    if of_case is not null and case_is_held(old.area_id, of_case) then
      raise exception 'this file has to stay for a legal case' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
create trigger file_held before delete or update of state on files for each row execute function keep_held_files();
create trigger file_held before delete or update of state on question_files for each row execute function keep_held_files();
