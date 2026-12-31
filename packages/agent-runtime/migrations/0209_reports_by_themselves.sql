-- 0209_reports_by_themselves: reports of the use that go out each Monday or on the first of a month (SEE-4, #2197). docs/agents/usage.md
--
-- Which reports an area has stands in its settings (`reports.<name>`). Here is when each one is due next, and to whom one went. No number of a report
-- and no address of an email is in these tables.

create table use_report_times (
  area_id text not null references areas (id),
  report text not null,                            -- `reports.<report>` of the settings
  line text not null,                              -- the times that it was planned with. With other ones it is planned anew
  next_at timestamptz not null,
  primary key (area_id, report)
);

-- One row for each person and time, or for the address of a program
create table use_report_sends (
  area_id text not null references areas (id),
  id text not null,                                -- the same for each try: a receiver knows a second one by it
  report text not null,
  due_at timestamptz not null,
  by text not null check (by in ('email', 'webhook')),
  person_id text references people (id),           -- null: a program, or nobody whom the setting names is here
  target text not null,                            -- the address of the program
  state text not null check (state in ('waits', 'sent', 'failed', 'left_out')), -- left_out: they may not see it on this day
  tries int not null default 0,
  next_at timestamptz,
  taken_until timestamptz,                         -- a program sends it until then
  from_day date,                                   -- the days of the report that went out
  to_day date,
  status int,                                      -- the number of the last answer over HTTP
  code text,                                       -- why it did not arrive, as a word. Never what the other side said
  created_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, id),
  check ((next_at is not null) = (state = 'waits')),
  check ((ended_at is null) = (state = 'waits')),
  check ((from_day is null) = (to_day is null))
);
-- However many programs see that a report is due, each person gets it once
create unique index use_report_sends_once_idx on use_report_sends (area_id, report, due_at, by, coalesce(person_id, target));
create index use_report_sends_due_idx on use_report_sends (area_id, next_at) where state = 'waits';

grant select, insert, update, delete on use_report_times, use_report_sends to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['use_report_times', 'use_report_sends'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;
