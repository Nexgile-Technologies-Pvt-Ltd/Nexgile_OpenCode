-- WHL-5 (#2248): lines of the report of a long run that ask the same stand in it once (docs/specs/recovery-runs.md#the-report,
-- apps/platform-api/src/specs/recovery/report-same.ts). same_as: the same_key of another line of the project that asks what this one asks, as the agent
-- said when it weighed them; the line's own same_key: a person said that it is something else, and the agent does not say it again. Null: nobody
-- said anything. It names no row: that line can have none, or be gone, and then this one stands alone.
--
-- Expand only: a new column.
alter table recovery_report_lines add column same_as text check (same_as ~ '^[0-9a-f]{64}$');
