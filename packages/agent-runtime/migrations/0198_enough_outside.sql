-- 0198_enough_outside: several people outside answer one question or approval, and a rule says how many of them have to say yes (STP-3, #2171).
--
-- Each of them says yes or no in their own row. Only the word that settles it stands in `decisions` too, so everything that counts decisions stays
-- as it is: all those outside together are one. Somebody of the area can ask one more person, or give another address for one who was not reached.
--
-- Lock footprint: columns with fixed defaults or none, so no table is written again. The new kind of email is looked for in no row of before.
alter table outside_people add column enough text;                                       -- how many have to say yes: one, all, each_group or a number. Null: the first answer counts
alter table outside_people add column party text;                                        -- the group to which they belong, for one yes of each
alter table outside_people add column same_as text;                                      -- another one with the same address, who gets the email
alter table outside_people add column said text check (said in ('yes', 'no'));          -- with a rule, or when they do not answer the question
alter table outside_people add column answer jsonb;                                       -- what they wrote, as the answer of a question: { answer, reason }
alter table outside_people add column answer_digest text;
alter table outside_people add column answer_size bigint;
-- Whom a person of the area has added: the address, the name, the language and the group, and whose words they read. Null: they stand in the request
alter table outside_people add column given jsonb;
alter table outside_people add column added_by text references people (id);
alter table outside_people add column instead_of text;                                    -- the one whose place they take
-- Those who can still answer are enough to settle it. While they are not, people of the area are asked
alter table outside_people add column can_settle boolean not null default true;

alter table outside_mails drop constraint outside_mails_kind_check;
alter table outside_mails add constraint outside_mails_kind_check check (kind in ('asked', 'remind', 'again', 'taken_back', 'settled')) not valid;

-- As in 0094, and whom a person of the area has added and what each of them has said go with the values of a run too.
create or replace function forget_run_rows(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  perform empty_run_values(p_area, p_runs);
  update run_steps set input = case when input is null and input_digest is null then null else 'null'::jsonb end, input_digest = null, input_size = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error) where area_id = p_area and run_id = any (p_runs);
  delete from question_files f using questions q where f.area_id = p_area and q.area_id = p_area and q.id = f.question_id and q.run_id = any (p_runs);
  update decisions set reason = case when reason is null then null else '[deleted]' end, own_reason = case when own_reason is null then null else '[deleted]' end, wanted = null, saw = '', seen_digest = ''
    where area_id = p_area and id = any (array(
      select d.id from approvals a, decisions d where a.area_id = p_area and a.run_id = any (p_runs) and d.area_id = p_area and d.approval_id = a.id union all
      select d.id from questions q, decisions d where q.area_id = p_area and q.run_id = any (p_runs) and d.area_id = p_area and d.question_id = q.id
    ));
  update outside_people set given = null, party = case when party is null then null else '[deleted]' end,
    answer = case when answer is null and answer_digest is null then null else 'null'::jsonb end, answer_digest = null, answer_size = null
    where area_id = p_area and id = any (array(
      select o.id from approvals a, outside_people o where a.area_id = p_area and a.run_id = any (p_runs) and o.area_id = p_area and o.approval_id = a.id union all
      select o.id from questions q, outside_people o where q.area_id = p_area and q.run_id = any (p_runs) and o.area_id = p_area and o.question_id = q.id
    ));
  update approvals set digest = 'deleted ' || id, request = '{}', request_digest = null, request_size = null, title = '[deleted]', ended_reason = case when ended_reason is null then null else '[deleted]' end
    where area_id = p_area and run_id = any (p_runs);
  update questions set request = '{}', request_digest = null, request_size = null, title = '[deleted]', ended_reason = case when ended_reason is null then null else '[deleted]' end,
    answer = case when answer is null and answer_digest is null then null else 'null'::jsonb end, answer_digest = null, answer_size = null
    where area_id = p_area and run_id = any (p_runs);
  update runs set values_deleted_at = coalesce(values_deleted_at, now()), cleanup_due = case when cleanup_due = 'record' then cleanup_due else 'values' end where area_id = p_area and id = any (p_runs);
end
$$;
