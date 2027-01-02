-- 0344_in_turns: two of our own agents do not agree, and set the same field to one value and back to the other, night after night (#2215). So each line of `left_there` says which
-- fields of its record it has set, and what stands in each then. docs/agents/changed-by-hand.md

-- The names of the fields are those of the package. What stands in them is a digest with a key of the Runtime, another one for each record, as in `value`. Null: nobody can say.
alter table left_there add column fields jsonb not null default '{}';
-- A person has said yes to this one, whatever the other one does.
alter table left_there add column agreed_at timestamptz;

-- `record` was made in another way before: together with the names of its fields. Nothing finds these lines any more.
-- few rows: the table is some hours old and no release has it
delete from left_there;
