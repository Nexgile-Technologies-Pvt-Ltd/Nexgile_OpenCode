-- GRF-2 (#2452): somebody who may write and not approve can want an entry out of the company map that counts (docs/cloud/company-map.md, "Taking out").
--
-- company_map_entries.leaving: somebody wants it out, and nobody has decided. Until then it counts as before. Who, when and why stands in `about`.
-- company_map_decisions.decision: `want_out`, and `keep` for somebody who decides against it.
--
-- Expand only: a column with a default, and a wider check.
alter table company_map_entries add column leaving boolean not null default false;
alter table company_map_decisions drop constraint company_map_decisions_decision_check;
alter table company_map_decisions add constraint company_map_decisions_decision_check
  check (decision in ('write', 'approve', 'reject', 'change', 'give', 'area', 'take', 'turn_down', 'stop', 'outdated', 'take_out', 'bring_back', 'back', 'want_out', 'keep')) not valid;
alter table company_map_decisions validate constraint company_map_decisions_decision_check;
