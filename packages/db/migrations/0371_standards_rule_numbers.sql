-- migrate: no-transaction
-- DSI-2 (#1111): only the rules of a standards file that count have a number of their own; a retired one keeps the number
-- it had without holding it. Built concurrently, and dropped first, because a failed build leaves an invalid index and
-- the file runs again from the top. 0372 then takes the old constraint away, so the rule holds all the time.
drop index concurrently if exists design_standard_rules_live_number_key;
create unique index concurrently design_standard_rules_live_number_key
  on design_standard_rules (standard_id, number) where retired_at is null;
