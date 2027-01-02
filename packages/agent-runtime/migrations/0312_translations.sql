-- 0312_translations: a text in the language of the person who has to say yes (#2215). An agent answers a customer in Polish, and whoever approves it reads
-- German. A model of the area translates it for them. The translation itself stands in the record of the run, with its personal data. Here stands only what
-- all of them have cost on a day, so that several programs together keep to the amount of the settings.

create table translation_costs (
  area_id text not null references areas (id),
  day date not null,
  usd numeric not null default 0 check (usd >= 0),
  calls int not null default 0,
  primary key (area_id, day)
);

grant select, insert, update, delete on translation_costs to nexgile_agents;

alter table translation_costs enable row level security;
alter table translation_costs force row level security;
create policy one_area on translation_costs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
