-- USE-6 (#2470): since when a watched number has the rule that it has (apps/platform-api/src/company-map/watched-numbers). What a look found before was judged by another limit, over other days, or by
-- another meaning of the number, so it says nothing about the number now, and the page says so. Null: since it was made.
-- Expand only: one column that is empty at first.
alter table company_map_number_watches add column rule_at timestamptz;
