-- CWK-3: what the second agent's checks of a cloud run left for the person (apps/platform-api/src/handoff/steps.ts), on the row of the
-- step `check` of each round.
--
-- `left_over`: when the thread reported, why nobody checked the change (only when nobody did), and the lines: how much each weighs, the
-- "Done when" line or the rule, the place in the change and an agent's words, with secrets masked. `told_key`: which of them, for which
-- pull request, its text says (apps/platform-api/src/handoff/pull-request-text.ts). Expand only; the policies of the table are 0455's.

alter table work_item_run_steps
  add column left_over jsonb check (jsonb_typeof(left_over) = 'object' and octet_length(left_over::text) <= 120000),
  add column told_key text check (char_length(told_key) between 1 and 100);
