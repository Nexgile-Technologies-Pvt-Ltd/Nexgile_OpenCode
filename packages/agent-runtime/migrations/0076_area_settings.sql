-- 0073_area_settings: settings of an area that administrators change in the Console (BAS-2, #1981).
--
-- A change is a row, and no row is ever changed or deleted: whoever goes back adds the old value once more. The newest row of a name holds, on
-- top of what the settings file says. The seal is made with a key of `encryptionKeys`, which is never in the database: a row that somebody wrote
-- here by hand holds nowhere. A value never has a secret in it, only the name of the place where one lies.

alter table areas add column settings_number int not null default 0; -- of the newest row of the area
alter table runs add column settings_number int;                     -- that number when the run began. Null: an older version began it

create table area_settings (
  area_id text not null references areas (id),
  number int not null check (number > 0),
  name text not null check (length(name) between 1 and 200),         -- content, models.main
  value jsonb,                                                       -- as the settings file writes it. Null: what the file says holds again
  replaces int,                                                      -- the row of this name before. Null: there was none
  back_to int,                                                       -- 0: to what the file says; else the row that has this value too. Null: a new value
  by_id text not null,
  approved_by text,                                                  -- the second person, where one was needed
  at timestamptz not null,
  reason text not null check (length(reason) between 1 and 2000),
  key_id text not null,
  seal bytea not null,
  primary key (area_id, number),
  foreign key (area_id, replaces) references area_settings (area_id, number),
  check (replaces < number),
  check (approved_by <> by_id)
);
-- of two changes that replace the same row, one comes too late
create unique index area_settings_replaces_idx on area_settings (area_id, name, (coalesce(replaces, 0)));
create index area_settings_name_idx on area_settings (area_id, name, number desc);

-- A change that needs a second administrator, until somebody decides about it.
create table area_setting_proposals (
  area_id text not null references areas (id),
  id text not null,
  name text not null check (length(name) between 1 and 200),
  value jsonb,
  replaces int,
  back_to int,
  by_id text not null,
  at timestamptz not null,
  reason text not null check (length(reason) between 1 and 2000),
  state text not null default 'waits' check (state in ('waits', 'approved', 'refused', 'withdrawn', 'outdated')),
  decided_by text,
  decided_at timestamptz,
  decided_reason text check (length(decided_reason) between 1 and 2000),
  number int,                                                        -- the change that it became
  primary key (area_id, id),
  foreign key (area_id, number) references area_settings (area_id, number),
  check ((state = 'waits') = (decided_at is null)),
  check ((state = 'approved') = (number is not null))
);
-- one at a time: the next one would replace a value that is not there yet
create unique index area_setting_proposals_waits_idx on area_setting_proposals (area_id, name) where state = 'waits';
create index area_setting_proposals_number_idx on area_setting_proposals (area_id, number) where number is not null;

grant select, insert on area_settings to nexgile_agents;
-- `keys renew` makes the seal anew with another key. What a row says, nobody changes
grant update (key_id, seal) on area_settings to nexgile_agents;
grant select, insert on area_setting_proposals to nexgile_agents;
grant update (state, decided_by, decided_at, decided_reason, number) on area_setting_proposals to nexgile_agents;

alter table area_settings enable row level security;
alter table area_settings force row level security;
create policy one_area on area_settings
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table area_setting_proposals enable row level security;
alter table area_setting_proposals force row level security;
create policy one_area on area_setting_proposals
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
