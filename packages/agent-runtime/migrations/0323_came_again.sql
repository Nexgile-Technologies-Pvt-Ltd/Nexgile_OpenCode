-- 0323_came_again: a customer wrote again about a case that had its run, and nobody heard of it: the second letter started nothing, which is right, and was gone (#2215). It stands in the
-- record of the run now (`case.came_again`). Here it is only counted, so that the lists and whoever has to say yes know at once that there is something. docs/agents/came-again.md
alter table cases add column came_again int not null default 0;   -- since the run of this case began that no other one goes on with
alter table cases add column came_read int not null default 0;    -- up to this number, somebody has read it
alter table decisions add column came_again int not null default 0;  -- so many things of `cases.came_again` whoever said this had before them
alter table event_arrivals add column came_as int;   -- its case has a run, and what this event says stands there now as something new: its number there
