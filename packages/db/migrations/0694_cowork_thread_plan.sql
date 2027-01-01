-- DOR-7 (#2312): the plan of a thread from outside, as its agent writes it down while it works (apps/platform-api/src/cowork/threads):
-- a list of {text, state} with the state waits, now or done, secrets masked. Only of a thread whose door shows it to people, such as a
-- ticket; null for every other one. And whether its runner has put it away because nothing of it is left to look at, so that nobody waits for a
-- pull request that will not come. Expand only.
alter table cowork_threads add column plan jsonb check (jsonb_typeof(plan) = 'array' and octet_length(plan::text) <= 32768),
  add column is_settled boolean not null default false;
