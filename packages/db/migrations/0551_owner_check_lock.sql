-- QAL (#1865): somebody writes into a project at the moment when an Owner is taken off it, or gets another role. The check "a project has an
-- Owner" (0012) asked for the strongest lock of the project's row. Whoever writes a row of the project holds its weakest one, by the foreign
-- key, and may ask for more after it (the next number of a work item): each waited for the other, and one of the two ended as an error.
--
-- `for no key update` is enough: two of these checks still wait for each other, so of two Owners who leave at once the second sees the first
-- one's change, and it no longer waits for a new row of the project. The project's key never changes.
--
-- Expand only: the body of one function. The way back is `for update` in it.
create or replace function spec_project_has_owner() returns trigger language plpgsql as $$
declare
  pid uuid;
begin
  pid := coalesce(old.project_id, new.project_id);
  perform 1 from spec_projects p where p.id = pid for no key update;
  if not found then
    return null;
  end if;
  if not exists (select 1 from spec_project_members m where m.project_id = pid and m.role = 'owner') then
    raise exception 'a spec project needs at least one owner' using errcode = 'NX001';
  end if;
  return null;
end
$$;
