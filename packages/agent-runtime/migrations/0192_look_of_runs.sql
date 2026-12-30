-- 0192_look_of_runs: which columns people see in the table of the runs, and how a view that somebody keeps arranges it (SEE-2, #2195).
-- docs/agents/console.md#rows-and-columns
alter table run_looks
  alter column cards drop not null,                -- null: nothing chosen, so the usual ones
  -- for `run`, `conversation` and `case` a list of {"id", "width"} from the left to the right. What is not here shows the usual columns
  add column columns jsonb not null default '{}' check (jsonb_typeof(columns) = 'object');

-- rows, sort, order and columns. Null: a view from before, which has only a filter
alter table run_views add column look jsonb check (jsonb_typeof(look) = 'object');
