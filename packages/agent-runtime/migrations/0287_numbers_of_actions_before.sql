-- 0287_numbers_of_actions_before: the numbers of 0286 for the actions that are over already (#2215). One that is not over gets them at its end. Each row is held meanwhile, so that
-- nobody deletes the values of an action in the same moment in which its numbers are written here; who works on a new action waits for nothing.
select set_config('agent_runtime.area_id', '*', true);
insert into action_numbers (area_id, number, run_id, attempt_id)
  select a.area_id, n.number, a.run_id, a.id
  from (select area_id, id, run_id, key, key_fields, output from action_attempts where ended_at is not null and (key_fields <> '[]' or output is not null) for share) a
    cross join lateral (select numbers_of(a.key_fields, a.output) as number union select 'nxg-' || left(a.key, 40) where a.key not like 'forgotten:%') n
  on conflict do nothing;
