-- 0335_words_taken_back: whoever pressed Yes for the wrong one could do nothing: in the same second the run went on (#2215). A decision counts after some seconds now, as the area
-- says, and until then whoever decided can take it back. docs/agents/approvals.md#i-have-pressed-the-wrong-one
--
-- From then on what has been decided counts. The request stays open until then, with the time in `next_at` too: a program of an older version does nothing before either.
alter table approvals add column counts_at timestamptz;

-- Nobody changes what somebody has said, so it stands beside it that they took it back: a later word of the same person, with the next number of `turn`.
alter table decisions drop constraint decisions_answer_check;
alter table decisions add constraint decisions_answer_check check (answer in ('yes', 'no', 'ask_back', 'answered', 'taken_back')) not valid;

-- While a Runtime is updated, a program of the version before works beside the new one. It does not know that somebody took their yes back, or that a no does not count yet, and would
-- take the yes of the next person as the last one that is missing. So the database itself lets nothing be given for which not enough people stand any more.
create function given_by_who_stands() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  says_yes int;
  says_no int;
begin
  if old.counts_at is null and not exists (select 1 from decisions where area_id = new.area_id and approval_id = new.id and answer = 'taken_back') then
    return new;
  end if;
  select count(*) filter (where answer = 'yes'), count(*) filter (where answer = 'no') into says_yes, says_no from (
    select distinct on (coalesce(outside_id::text, person_id)) answer from decisions
    where area_id = new.area_id and approval_id = new.id and answer in ('yes', 'no', 'taken_back') order by coalesce(outside_id::text, person_id), turn desc) last_words;
  if says_no > 0 or says_yes < new.people_needed then
    raise exception 'The approval % is not given: % of % people say yes, and % say no. Somebody took their word back.', new.id, says_yes, new.people_needed, says_no using errcode = 'check_violation';
  end if;
  return new;
end
$$;
create trigger approvals_given before update of state on approvals for each row when (new.state = 'given' and old.state = 'open') execute function given_by_who_stands();
