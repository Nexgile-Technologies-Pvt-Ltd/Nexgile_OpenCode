-- 0220_yes_for_later: a yes can say when it goes out (APP-2, #2147). docs/agents/approvals.md#a-yes-for-later
--
-- The request stays open until then, with the time in `goes_at` and in `next_at`: whoever asks whether it was given hears no before, also from a program of an older version.
alter table approvals add column goes_at timestamptz;
-- What the person said with their yes. Null: at once.
alter table decisions add column goes_at timestamptz;
-- A person who has put it off can name another time, or say no after all. Each of their words has a number.
alter table decisions add column turn int not null default 0 check (turn >= 0);
