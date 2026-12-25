-- 0061_run_to_list: an event of a run no longer writes every index of `runs` anew (SHP-5, #1441). `runs_unlisted_idx` looks at `event_count`,
-- which each event changes. So PostgreSQL could not leave the indexes alone, and wrote a new entry into all fourteen, 28 times for a small case.
-- This column says only whether the run has events that are on no signed list, and changes with the first event after a list, and with the list.
--
-- A trigger keeps it, and not the program: an older program beside this one, or after a step back, knows nothing of it. It is no generated
-- column, because that would write every row of the table anew.

alter table runs add column to_list boolean not null default false;

create function note_run_to_list() returns trigger language plpgsql as $$
begin
  new.to_list := new.event_count > new.listed_count;
  return new;
end
$$;
create trigger runs_to_list before insert or update on runs for each row
  when (new.to_list is distinct from (new.event_count > new.listed_count)) execute function note_run_to_list();
