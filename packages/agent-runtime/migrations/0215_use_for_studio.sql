-- 0215_use_for_studio: the use of agents for the reports over all Runtimes in Studio (SEE-4, #2197). docs/agents/all-runtimes.md
--
-- An area tells Studio of its use only when its administrators have said so. Then each day on which something changed is told as a whole, so this
-- knows only which days those are.

-- The areas that tell it, and what Studio has heard. No row: nothing was told, or it was taken back
create table studio_use_areas (
  area_id text primary key references areas (id),
  tells text not null check (tells in ('numbers', 'people')),
  told_to text not null                            -- of which pairing, and with what kept back: another one has none of the days
);
create table studio_use_days (
  area_id text not null references areas (id),
  day date not null,                               -- in the time zone of the area
  version int not null default 1,                  -- goes up with each change
  told int not null default 0,                     -- the version that Studio has
  primary key (area_id, day)
);
grant select, insert, update, delete on studio_use_areas, studio_use_days to nexgile_agents;
alter table studio_use_areas enable row level security;
alter table studio_use_areas force row level security;
create policy one_area on studio_use_areas
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table studio_use_days enable row level security;
alter table studio_use_days force row level security;
create policy one_area on studio_use_days
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- Every day that has something, of the last 400, which is as long as Studio keeps them. A day without anything is told too, once: it is cheap.
create function note_all_use_days(p_area text) returns void language sql as $$
  insert into studio_use_days as d (area_id, day)
    select t.area_id, day::date from studio_use_areas t join usage_areas u on u.area_id = t.area_id
      cross join lateral generate_series(
        greatest(least((select min(day) from usage_days where area_id = t.area_id), (select (min(at) at time zone u.time_zone)::date from run_facts where area_id = t.area_id)), (now() at time zone u.time_zone)::date - 399)::timestamp,
        ((now() at time zone u.time_zone)::date)::timestamp, interval '1 day') day
    where t.area_id = p_area
    on conflict (area_id, day) do update set version = d.version + 1
$$;

-- Somebody has left, nobody is named any more, or the days begin at another hour: then the days of before are others too
create function note_other_use() returns trigger language plpgsql as $$
begin
  perform note_all_use_days(new.area_id);
  return null;
end
$$;
create trigger studio_use_gone after update of runs_too on usage_gone for each row when (new.runs_too) execute function note_other_use();
create trigger studio_use_rules after update on usage_areas for each row
  when (old.by_person <> new.by_person or old.time_zone <> new.time_zone or (old.left_before is not null and new.left_before is null)) execute function note_other_use();
