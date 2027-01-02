-- MCH-11 (#2336): people who work on an own machine get time to push before an administrator empties it.
--
-- own_machines.empties_at: when everything on a paused machine is stopped; null: nobody planned it. It counts only while the machine is paused and not emptied yet: whoever ends
-- the pause calls it off. No check says so, because a release that does not know the column ends pauses too.

alter table own_machines add column empties_at timestamptz;
