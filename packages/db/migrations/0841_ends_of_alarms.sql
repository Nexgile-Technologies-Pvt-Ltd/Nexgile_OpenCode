-- BTN-4, END-5 (#2215): which alarms of a project ended lately (apps/platform-api/src/feedback/alarms/ends.ts, docs/specs/feedback.md#alarms-from-production).
-- A monitoring tool sends a message again when nobody answered, and by then the next one may be here: "over" first, and then "it began".
-- `[{ r, at }]`: a digest of what ended and the sender's own time of it in milliseconds, 100 of them at most, for two days. No text.
-- Expand only: one column that is empty at first; the release before this one does not know it.
alter table feedback_alarm_addresses add column ends_heard jsonb not null default '[]'::jsonb check (jsonb_typeof(ends_heard) = 'array');
