-- 0054_looked_at_first: what a person answers and what an event brings is looked at where it comes in, before anything of it is kept
-- (SHP-3, #1492). Until now it lay in these tables, in the record and in the tables of the engine as it came, also what the area hides.

-- The answer holds signs in place of what the area hides. False: a program from before this file took the answer, and the step looks at it.
alter table questions add column is_looked_at boolean not null default false;

-- What the step takes from the event: the "output" of the step in its file. Null: the step waits since before this file. What comes for it
-- goes to the step as it is, and the step looks at it.
alter table event_waits add column takes jsonb;  -- {"type": "object", "properties": {"amount": {"type": "string"}}}
