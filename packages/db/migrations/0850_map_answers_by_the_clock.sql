-- ACR (#2430): an order to ask the company map by the clock waits for a program that knows the map (0839, docs/cloud/data-questions.md, "A page over the company map").
--
-- The release before 0839 looks at the same orders: it finds no page for one of the map, because it reads pages with their connection, and takes that for a right that is gone. It stopped the
-- order for good and told whoever gets the answer so, for an order that the newer release had made: while an update is put in place both run side by side, and after a step back it runs alone.
-- A program takes a run by writing its name into held_by, and lets go of it when another name stands there. So data_schedule_runs_map_guard leaves the row as it is when a run of such a page is
-- taken under a name of before ("data:…"); a program that knows the map writes "map:…". The run waits on, and who knows the map takes it at its next look, within twelve hours.
--
-- Expand only: a function and a trigger.
create function data_schedule_runs_map_guard() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if exists (
    select 1 from public.data_schedules s join public.data_pages p on p.org_id = s.org_id and p.id = s.page_id
    where s.org_id = new.org_id and s.id = new.schedule_id and p.connection_id is null
  ) then
    return null;
  end if;
  return new;
end
$$;
revoke all on function data_schedule_runs_map_guard() from public;
create trigger data_schedule_runs_map_guard before update of held_by on data_schedule_runs for each row when (new.held_by like 'data:%') execute function data_schedule_runs_map_guard();
