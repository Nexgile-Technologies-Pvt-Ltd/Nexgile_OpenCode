-- 0257_classes_of_information: a class such as PROTECTED goes along with a case, a document and a file (GRD-3, #2181), and says who sees it. docs/agents/classes-of-information.md.
--
-- Who sees it is held here and not in each page: a request of a person carries in the setting `agent_runtime.hidden` the classes that this person may not see, as
-- ` area/class area/class `, with `-` for a case without a class. A row of such a case is then not there, whatever asks for it. The work of the Runtime itself has no
-- such setting and sees everything. Without the setting a policy costs one look at it.

-- The class of a case. No row: nothing in it has said one. `rank`: how high it is in its scheme, because a class only goes up by itself.
create table case_classes (
  area_id text not null references areas (id),
  case_id text not null,
  class text not null,
  rank smallint not null,
  at timestamptz not null,
  primary key (area_id, case_id)
);

-- What has said a class of a case: a text with a marking, a file, a document, the workflow, a person, or a run that has begun this one. `mark` is a digest of it, never its words.
create table class_marks (
  area_id text not null references areas (id),
  case_id text not null,
  mark text not null,
  class text not null,
  rank smallint not null check (rank >= 0),
  source text not null check (source in ('text', 'file', 'not_read', 'document', 'workflow', 'person', 'run', 'kept')),
  -- the file, the document, the person, the change (`class_changes`), the value that another run has kept, or the case of the run that belongs to it
  source_id text,
  run_id text,
  at timestamptz not null,
  -- the case has gone up by it, and what it had before
  has_raised boolean not null default false,
  before text,
  -- the change by which two people have said that this no longer counts
  set_aside_by text,
  primary key (area_id, case_id, mark)
);

-- A class goes down only when one person asks for it with a reason and another one agrees.
create table class_changes (
  area_id text not null references areas (id),
  id text not null,
  case_id text not null,
  -- null: it is about the case itself
  file_id text,
  -- where somebody asked for it; its record says who agreed
  run_id text not null,
  from_class text not null,
  -- null: none
  to_class text,
  reason text not null check (length(reason) between 1 and 2000),
  asked_by text not null,
  asked_at timestamptz not null,
  decided_by text,
  decided_at timestamptz,
  decision text check (decision in ('approved', 'rejected', 'withdrawn', 'outdated')),
  note text check (length(note) <= 2000),
  primary key (area_id, id),
  check ((decided_at is null) = (decision is null)),
  -- nobody agrees to what they ask for themselves
  check (decision is distinct from 'approved' or decided_by <> asked_by)
);
create unique index class_changes_open on class_changes (area_id, case_id, coalesce(file_id, '')) where decision is null;
create index class_changes_case on class_changes (area_id, case_id);

-- `class_from`: `text` (a marking in it), `copy` (a text with this class has the same bytes or the same words), `person`, `not_read` (nobody could read it, so it counts as the highest class that a rule names).
-- `class_stated`: what whoever gave the file has said about it, before anybody has looked into it.
alter table files add column class text, add column class_rank smallint, add column class_from text, add column class_stated text;
alter table files add constraint files_class_from_check check (class_from in ('text', 'copy', 'person', 'not_read')) not valid;
-- `class_looked`: somebody has looked for a class in it. Those of before are looked at once an area has a rule for classes, and until then nobody sees them who may not see everything.
alter table search_documents add column class text, add column class_looked boolean not null default false;
-- Of the texts of a file and of a document with a class: keyed digests of runs of 12 words, so that a part of it that somebody pastes elsewhere has its class too. No word can be read from them.
create table class_prints (
  area_id text not null references areas (id),
  source_id text not null,
  print text not null,
  class text not null,
  rank smallint not null,
  primary key (area_id, print, source_id)
);
create index class_prints_source on class_prints (area_id, source_id);
-- what a workflow keeps for its next run
alter table kept_values add column class text, add column class_rank smallint;

-- `cost 1`: with what they really cost the planner would read tables in another order, in every area, also where nobody hides anything
create function hides_class(p_area text, p_class text) returns int language plpgsql stable parallel safe cost 1 as $$
begin
  return case when strpos(coalesce(current_setting('agent_runtime.hidden', true), ''), ' ' || p_area || '/' || coalesce(p_class, '-') || ' ') > 0 then 1 else 0 end;
end
$$;

create function hides_case(p_area text, p_case text) returns int language plpgsql stable parallel safe cost 1 as $$
declare
  found_class text;
begin
  -- whoever has just said something with a class goes on seeing the case until their request is over (`raise_class`)
  if strpos(coalesce(current_setting('agent_runtime.hidden', true), ''), ' =' || p_case || ' ') > 0 then return 0; end if;
  select class into found_class from case_classes where area_id = p_area and case_id = p_case;
  return hides_class(p_area, found_class);
end
$$;

-- a run whose case is hidden is not there
create function hides_run(p_area text, p_run text) returns int language plpgsql stable parallel safe cost 1 as $$
begin
  if p_run is null then return 0; end if;
  perform 1 from runs where area_id = p_area and id = p_run;
  return case when found then 0 else 1 end;
end
$$;

create function hides_conversation(p_area text, p_conversation text) returns int language plpgsql stable parallel safe cost 1 as $$
begin
  perform 1 from conversations where area_id = p_area and id = p_conversation;
  return case when found then 0 else 1 end;
end
$$;

create function hides_request(p_area text, p_approval text, p_question text) returns int language plpgsql stable parallel safe cost 1 as $$
begin
  if p_approval is not null then perform 1 from approvals where area_id = p_area and id = p_approval;
  else perform 1 from questions where area_id = p_area and id = p_question;
  end if;
  return case when found then 0 else 1 end;
end
$$;

-- whoever has handed in a file has it anyway, so they see it until a case or a knowledge base has it (`ownFiles` in store/viewer.ts)
create function hides_file(p_area text, p_class text, p_case text, p_base text, p_as text, p_by text) returns int language plpgsql stable parallel safe cost 1 as $$
begin
  if p_case is null and p_base is null and strpos(coalesce(current_setting('agent_runtime.hidden', true), ''), ' @' || encode(sha256(convert_to(p_as || ':' || p_by, 'UTF8')), 'hex') || ' ') > 0 then return 0; end if;
  if p_case is not null and strpos(coalesce(current_setting('agent_runtime.hidden', true), ''), ' =' || p_case || ' ') > 0 then return 0; end if;
  if p_class is not null and hides_class(p_area, p_class) = 1 then return 1; end if;
  return case when p_case is null then 0 else hides_case(p_area, p_case) end;
end
$$;

create function hides_document(p_area text, p_document uuid) returns int language plpgsql stable parallel safe cost 1 as $$
begin
  if p_document is null then return 0; end if;
  perform 1 from search_documents where area_id = p_area and id = p_document;
  return case when found then 0 else 1 end;
end
$$;

-- where a file lies is as closed as the file
create function hides_link(p_area text, p_file text) returns int language plpgsql stable parallel safe cost 1 as $$
begin
  perform 1 from files where area_id = p_area and id = p_file;
  return case when found then 0 else 1 end;
end
$$;

create function hides_piece(p_area text, p_piece text) returns int language plpgsql stable parallel safe cost 1 as $$
begin
  perform 1 from quality_pieces where area_id = p_area and id = p_piece;
  return case when found then 0 else 1 end;
end
$$;

-- Something in a case has said a class. The case gets it when that is a higher one, and so do the cases of the runs that have begun this one, because what comes out of
-- it goes there, and of those that it has begun and that still work. What two people have set aside says nothing any more.
create function raise_class(p_area text, p_case text, p_mark text, p_class text, p_rank smallint, p_source text, p_source_id text, p_run text, p_at timestamptz) returns void language plpgsql as $$
declare
  one text;
  kept class_marks;
  had case_classes;
  -- what this request does not see. Here everything is seen: what a person has written can hide the case from them
  hidden text := coalesce(current_setting('agent_runtime.hidden', true), '');
  sees text := '';
begin
  if hidden <> '' then perform set_config('agent_runtime.hidden', '', true); end if;
  for one in
    with recursive up as (
      select p_case as id
      union
      select p.case_id from up join runs r on r.area_id = p_area and r.case_id = up.id and r.parent_run_id is not null join runs p on p.area_id = p_area and p.id = r.parent_run_id
    ), down as (
      select id from up
      union
      select c.case_id from down join runs r on r.area_id = p_area and r.case_id = down.id and r.ended_at is null join runs c on c.area_id = p_area and c.parent_run_id = r.id and c.ended_at is null
    )
    select id from down order by id
  loop
    -- a first row that holds the place, so that two texts of one moment come one after the other
    insert into case_classes (area_id, case_id, class, rank, at) values (p_area, one, p_class, -1, p_at) on conflict do nothing;
    select * into had from case_classes where area_id = p_area and case_id = one for update;
    select * into kept from class_marks where area_id = p_area and case_id = one and mark = p_mark;
    if (found and (kept.set_aside_by is not null or kept.rank >= p_rank and had.rank >= p_rank)) or (had.rank >= p_rank and (select count(*) from class_marks where area_id = p_area and case_id = one) >= 50) then
      -- it is known, or there are reasons enough
      delete from case_classes where area_id = p_area and case_id = one and rank = -1;
      continue;
    end if;
    insert into class_marks (area_id, case_id, mark, class, rank, source, source_id, run_id, at, has_raised, before)
      values (p_area, one, p_mark, p_class, p_rank, case when one = p_case then p_source else 'run' end, case when one = p_case then p_source_id else p_case end, case when one = p_case then p_run end, p_at,
        had.rank < p_rank, case when had.rank >= 0 then had.class end)
      on conflict (area_id, case_id, mark) do update set class = excluded.class, rank = excluded.rank, at = excluded.at, has_raised = excluded.has_raised, before = excluded.before;
    if had.rank < p_rank then
      if hidden <> '' and strpos(hidden, ' ' || p_area || '/' || case when had.rank < 0 then '-' else had.class end || ' ') = 0 then sees := sees || ' =' || one || ' '; end if;
      update case_classes set class = p_class, rank = p_rank, at = p_at where area_id = p_area and case_id = one;
      -- what it has kept for the next runs goes along
      update kept_values v set class = p_class, class_rank = p_rank from runs r join kept_changes k on k.area_id = r.area_id and k.run_id = r.id
        where r.area_id = p_area and r.case_id = one and v.area_id = k.area_id and v.id = k.value_id and v.value is not null and coalesce(v.class_rank, -1) < p_rank;
    end if;
  end loop;
  if hidden <> '' then perform set_config('agent_runtime.hidden', hidden || sees, true); end if;
end
$$;

-- A run that another one begins works with what that one gave it, so its case has at least the same class. The same for a try that goes on from another one.
create function class_goes_along(p_area text, p_from text, p_to text, p_at timestamptz) returns void language plpgsql as $$
declare
  above case_classes;
begin
  if p_from is null or p_from = p_to then return; end if;
  select * into above from case_classes where area_id = p_area and case_id = p_from;
  if not found then return; end if;
  perform raise_class(p_area, p_to, 'run ' || p_from || ' ' || above.class, above.class, above.rank, 'run', p_from, null, p_at);
end
$$;
create function run_takes_class() returns trigger language plpgsql as $$
begin
  perform class_goes_along(new.area_id, (select case_id from runs where area_id = new.area_id and id = new.parent_run_id), new.case_id, new.created_at);
  return null;
end
$$;
create trigger run_takes_class after insert on runs for each row when (new.parent_run_id is not null) execute function run_takes_class();
create function try_takes_class() returns trigger language plpgsql as $$
begin
  perform class_goes_along(new.area_id, new.from_try, new.id, new.created_at);
  return null;
end
$$;
create trigger try_takes_class after insert on cases for each row when (new.from_try is not null) execute function try_takes_class();

-- A file with a class that comes into a case, or one of a case whose class is read: the case has it too. The same bytes say it once.
create function file_gives_class() returns trigger language plpgsql as $$
begin
  perform raise_class(new.area_id, new.case_id, 'file ' || coalesce(new.digest, new.id), new.class, new.class_rank, case when new.class_from = 'not_read' then 'not_read' else 'file' end, new.id, new.run_id, now());
  return null;
end
$$;
-- What is known of a text goes with the text.
create function forget_class_prints() returns trigger language plpgsql as $$
begin
  delete from class_prints where area_id = old.area_id and source_id = old.id::text;
  return null;
end
$$;
create trigger forget_class_prints after delete on search_documents for each row when (old.class is not null) execute function forget_class_prints();
create trigger forget_class_prints_of_deleted after delete on files for each row when (old.class is not null) execute function forget_class_prints();
create trigger forget_class_prints after update of state on files for each row when (new.state = 'gone' and new.class is not null) execute function forget_class_prints();
create trigger forget_class_prints_of_deleted after delete on question_files for each row execute function forget_class_prints();
create trigger forget_class_prints after update of state on question_files for each row when (new.state = 'gone') execute function forget_class_prints();
create trigger file_gives_class after insert or update of class, case_id on files for each row when (new.class is not null and new.case_id is not null) execute function file_gives_class();

-- What a run keeps for the next ones has the class of its case, until nothing of it is kept any more.
create function kept_takes_class() returns trigger language plpgsql as $$
declare
  its case_classes;
begin
  if new.does = 'forget' then
    update kept_values set class = null, class_rank = null where area_id = new.area_id and id = new.value_id and class is not null and value is null;
    return null;
  end if;
  select c.* into its from runs r join case_classes c on c.area_id = r.area_id and c.case_id = r.case_id where r.area_id = new.area_id and r.id = new.run_id;
  if found then update kept_values set class = its.class, class_rank = its.rank where area_id = new.area_id and id = new.value_id and coalesce(class_rank, -1) < its.rank; end if;
  return null;
end
$$;
create trigger kept_takes_class after insert on kept_changes for each row execute function kept_takes_class();

-- What a person wrote about a case goes with its data.
create function forget_class_reasons() returns trigger language plpgsql as $$
begin
  update class_changes set reason = '[deleted]', note = case when note is null then null else '[deleted]' end where area_id = new.area_id and case_id = new.id;
  return null;
end
$$;
create trigger forget_class_reasons after update of data_key_destroyed_at on cases for each row when (old.data_key_destroyed_at is null and new.data_key_destroyed_at is not null) execute function forget_class_reasons();

do $$
declare
  t text;
begin
  foreach t in array array['case_classes', 'class_marks', 'class_changes', 'class_prints'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($f$create policy one_area on %I using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$f$, t);
    execute format('grant select, insert, update on %I to nexgile_agents', t);
  end loop;
  grant delete on case_classes, class_prints to nexgile_agents;
end $$;

-- `(select …)`: whether something is hidden is asked once for a question and not for each row.
-- `… = 1`, negated: the planner takes that for nearly every row, as it is. Of a yes or no that it cannot look into it would expect half of them.
do $$
declare
  t text;
begin
  foreach t in array array[
    'action_attempts', 'agent_memory_proposals', 'case_signs', 'computers', 'conversations', 'hidden_values', 'knowledge_from_runs', 'runs',
    'try_worlds', 'workbenches', 'write_rights'
  ] loop
    execute format($f$create policy who_sees_it on %I as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_case(area_id, case_id) else 0 end = 1))$f$, t);
  end loop;
  foreach t in array array[
    'a2a_call_backs', 'a2a_talks', 'a2a_tasks', 'a2a_waits', 'agent_memory_calls', 'agent_memory_entries', 'answers_not_right', 'approvals',
    'asked_back', 'calls_at_work', 'case_set_runs', 'case_tests', 'conversation_sheets', 'conversation_summaries', 'conversation_turns',
    'event_arrivals', 'event_waits', 'file_links', 'kept_changes', 'kept_entries', 'leaving_results', 'model_calls', 'observations', 'page_pieces', 'page_waits',
    'quality_pieces', 'quality_round_scores', 'quality_round_works', 'quality_runs', 'quality_scores', 'questions', 'read_pages', 'run_events',
    'run_marks', 'run_news', 'run_news_unnumbered', 'run_releases', 'run_series', 'run_steps', 'run_tags', 'run_tries', 'run_webhooks',
    'schedule_starts', 'source_answers', 'starts', 'stopped_runs', 'trigger_events', 'unsent_events', 'webhook_calls', 'workbench_changes',
    'workbench_parts', 'workbench_repositories', 'worker_calls', 'wrong_cases'
  ] loop
    execute format($f$create policy who_sees_it on %I as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1))$f$, t);
  end loop;
  foreach t in array array['conversation_events', 'conversation_heard'] loop
    execute format($f$create policy who_sees_it on %I as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_conversation(area_id, conversation_id) else 0 end = 1))$f$, t);
  end loop;
  foreach t in array array['decisions', 'outside_people'] loop
    execute format($f$create policy who_sees_it on %I as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_request(area_id, approval_id, question_id) else 0 end = 1))$f$, t);
  end loop;
  foreach t in array array['knowledge_fact_compared', 'knowledge_fact_documents', 'knowledge_facts', 'knowledge_items', 'search_parts', 'search_vectors'] loop
    execute format($f$create policy who_sees_it on %I as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_document(area_id, document_id) else 0 end = 1))$f$, t);
  end loop;
end $$;
-- numbers are counted from all of these, so here the cases that are hidden are read once: 50,000 rows take 40 ms and not half a second
create policy who_sees_it on run_facts as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then case
    when exists (select 1 from case_classes c where c.area_id = run_facts.area_id and c.case_id = run_facts.case_id and hides_class(c.area_id, c.class) = 1
      and strpos(current_setting('agent_runtime.hidden', true), ' =' || c.case_id || ' ') = 0) then 1
    when strpos(current_setting('agent_runtime.hidden', true), ' ' || area_id || '/- ') = 0 then 0
    when exists (select 1 from case_classes c where c.area_id = run_facts.area_id and c.case_id = run_facts.case_id) or strpos(current_setting('agent_runtime.hidden', true), ' =' || case_id || ' ') > 0 then 0
    else 1 end else 0 end = 1));
create policy who_sees_it on cases as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_case(area_id, id) else 0 end = 1));
create policy who_sees_it on class_marks as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_case(area_id, case_id) else 0 end = 1));
create policy who_sees_it on files as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_file(area_id, class, case_id, base_id, given_as, given_by) else 0 end = 1));
create policy who_sees_it on linked_files as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_link(area_id, file_id) else 0 end = 1));
create policy who_sees_it on search_documents as restrictive for select
  using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_class(area_id, case when class_looked then class else '?' end) else 0 end = 1));
create policy who_sees_it on quality_piece_scores as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_piece(area_id, piece_id) else 0 end = 1));
create policy who_sees_it on kept_values as restrictive for select
  using (not (case when class is not null and (select current_setting('agent_runtime.hidden', true) <> '') then hides_class(area_id, class) else 0 end = 1));
create policy who_sees_it on question_files as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_request(area_id, null, question_id) else 0 end = 1));
create policy who_sees_it on class_changes as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_case(area_id, case_id) else 0 end = 1));
