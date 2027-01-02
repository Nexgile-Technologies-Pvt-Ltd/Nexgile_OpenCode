-- 0308_versions_of_models: which model answers behind a name (#2215). A maker can put another model behind the same name, such as a newer one behind
-- a name without a day, or the next version into a deployment. Nobody has changed a setting then, and the answers can be different. Each answer says
-- what its model is called, and the record of its run has it. Here stands since when an area gets answers of each version, so that somebody hears of it.

create table model_versions (
  area_id text not null references areas (id),
  connection text not null,
  model text not null,                             -- the name in the settings
  version text not null,                           -- what the maker calls the model that answered. Never the name itself: that says nothing
  first_at timestamptz not null,
  last_at timestamptz not null check (last_at >= first_at), -- written once an hour, and at once when another version answers
  told_at timestamptz,                             -- when the operators were told that it answers. Null: they still have to be, also after a program that ended in the middle
  primary key (area_id, connection, model, version)
);

grant select, insert, update, delete on model_versions to nexgile_agents;
alter table model_versions enable row level security;
alter table model_versions force row level security;
create policy one_area on model_versions
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
