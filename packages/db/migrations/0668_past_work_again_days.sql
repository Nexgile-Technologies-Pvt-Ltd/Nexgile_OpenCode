-- PAS-3 (#2270): the days of an item from the past say when it was built, not when it is to be ready. Somebody opens it again: with the mark
-- `from_past` (0598) its days go too, else work of today would be overdue from its first moment, by a day that nobody set. A day that a person
-- set stays: the item's changes name it. The proposal of the past keeps the days as they were (`past_work_items`).
--
-- Expand only: the function is replaced, the trigger stays. The release before this one works with either.
create or replace function work_items_past_again() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  new.from_past := false;
  if new.start_date is not distinct from old.start_date
    and not exists (select 1 from work_item_events e where e.org_id = new.org_id and e.item_id = new.id and e.field = 'startDate') then
    new.start_date := null;
  end if;
  if new.due_date is not distinct from old.due_date
    and not exists (select 1 from work_item_events e where e.org_id = new.org_id and e.item_id = new.id and e.field = 'dueDate') then
    new.due_date := null;
  end if;
  return new;
end
$$;
