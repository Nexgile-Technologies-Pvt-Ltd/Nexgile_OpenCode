-- 0183_proof_days: what the record of an area held on each day that proves the rules of the ready sets for standards, and how the settings, the people
-- and the keys stood on it (GRD-1, #2179). docs/agents/rules-for-laws.md. Numbers and days only. The program counts today and yesterday again until a day is
-- over, and writes the same numbers when it does it twice, so a program that is killed loses and doubles nothing.

create table proof_days (
  area_id text not null references areas (id),
  day date not null,                               -- in the time zone of the area
  counts jsonb,                                    -- { "texts": [1204, 3], "runs": [88, null] }: how many, and how many exceptions. Null: not counted yet
  facts jsonb,                                     -- { "record_days": [90, null] }: the least and the most of the day; null in it: without end. Null: no program looked on this day
  is_whole boolean not null default false,         -- counted after the day was over: it is not counted again
  version int not null default 1,                  -- goes up with each change
  told int not null default 0,                     -- the version that Studio has
  primary key (area_id, day)
);
create index proof_days_told_idx on proof_days (day, area_id) where told < version;

grant select, insert, update, delete on proof_days to nexgile_agents;

alter table proof_days enable row level security;
alter table proof_days force row level security;
create policy one_area on proof_days
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- the file with the settings as the program had read it at its last start: { "digest": "…", "numbers": { "session_hours": 12 } }, the numbers that a rule of a
-- set can ask for. A start with another file stands in the record of the area. Null: nobody has noted one yet
alter table areas add column settings_file jsonb;
