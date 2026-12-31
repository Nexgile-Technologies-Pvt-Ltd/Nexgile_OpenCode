-- 0205_mail_designs: the designs of an organisation for the emails in which agents ask people (STP-3, #2171). docs/agents/mail-designs.md
--
-- `mail_designs` is of the whole Runtime: the version in use of each design, as it was signed. Whoever draws an email looks at the signature again, so
-- nobody who may write into this database changes how the emails of the company look. `mail_design_choices` and `mail_fronts` are what an area says:
-- which design it uses, and which pages may stand in front of ours. Without a row, its emails look as before.

create table mail_designs (
  name text primary key check (length(name) between 1 and 100),       -- by which a package names it
  number int not null check (number > 0),                             -- of the version, as the organisation counts them
  title text not null,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),             -- the SHA-256 of what was signed
  file bytea not null check (octet_length(file) <= 500000),
  by_id text not null,                                                -- `studio`, or the id of the person who brought the file
  at timestamptz not null
);
grant select, insert, update, delete on mail_designs to nexgile_agents;

-- the designs of which Studio has told, whether or not their files are here: [{"id": "suppliers", "title": "…", "number": 3, "digest": "…"}]
alter table studio_link add column mail_designs jsonb;
alter table studio_link add column mail_designs_digest text;

create table mail_design_choices (
  area_id text primary key references areas (id),
  design text,                                                        -- null: none, so its emails look as before
  reason text not null,
  set_by text not null references people (id),
  set_at timestamptz not null
);
create table mail_fronts (
  area_id text not null references areas (id),
  address text not null check (length(address) between 1 and 500),
  reason text not null,
  added_by text not null references people (id),
  added_at timestamptz not null,
  primary key (area_id, address)
);
grant select, insert, update on mail_design_choices to nexgile_agents;
grant select, insert, delete on mail_fronts to nexgile_agents;

alter table mail_design_choices enable row level security;
alter table mail_design_choices force row level security;
create policy one_area on mail_design_choices
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table mail_fronts enable row level security;
alter table mail_fronts force row level security;
create policy one_area on mail_fronts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
