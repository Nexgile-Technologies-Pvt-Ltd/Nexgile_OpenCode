-- OBS-5 (#1971): a number on the page over all Runtimes opens the runs behind it, in the Console of its Runtime (docs/agents/all-runtimes.md).
--
-- studio_runtimes.console_address: where people open that Console, as the Runtime told it last. Null: its settings do not let Studio know it, or it
-- is older than that.
--
-- Expand only: one column that is null.
alter table studio_runtimes add column console_address text check (length(console_address) <= 300);
