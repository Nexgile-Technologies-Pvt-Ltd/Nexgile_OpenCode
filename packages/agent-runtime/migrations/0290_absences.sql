-- 0290_absences: somebody is away for some days, and a role that ends on a day (#2215). docs/agents/approvals.md#when-somebody-is-away
-- Who is away now, or will be. Why is asked of nobody, and a row goes as soon as its last day is over, so nobody can read later how often somebody was away.
create table absences (
  area_id text not null references areas (id) on delete cascade,
  person_id text not null references people (id) on delete cascade,
  first_day date not null,                           -- by the time zone of the area, as the last day
  last_day date not null,
  said_by text not null,                             -- the person, or an administrator of the area
  said_at timestamptz not null,
  primary key (area_id, person_id),
  check (first_day <= last_day)
);
-- the person says it for all of their areas, and a person who is deleted takes them along
create index absences_person_idx on absences (person_id);
grant select, insert, update, delete on absences to nexgile_agents;
alter table absences enable row level security;
alter table absences force row level security;
create policy one_area on absences
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- The stand-in was asked before the deadline, because too few of those who are asked first were here. Whoever reads a decision later sees why it was theirs.
alter table approvals add column passed_on boolean not null default false;
alter table questions add column passed_on boolean not null default false;

-- The last day on which somebody has a role that was given by hand. Null: until somebody takes it.
alter table area_roles add column until_day date check (until_day is null or source = 'hand');
create index area_roles_until_idx on area_roles (area_id, until_day) where until_day is not null;
