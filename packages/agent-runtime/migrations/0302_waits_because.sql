-- 0302_waits_because: why a step waits by itself (#2215). Its page said only when it goes on: "Goes on by itself on 2 January 2027, 10:32". Whether the
-- system takes no more calls, or a colleague has the file open there, stood in the last event, and nobody who read the top of the page saw it.
-- The code of the outcome stands here as long as the step waits, such as 'in_use'. Null: it waits for the time that the package names, or for a person.

alter table run_steps add column waits_because text;
