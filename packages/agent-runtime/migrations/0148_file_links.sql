-- Links that open one file of a case for a short time, for a system that fetches it by itself (FIL-5, #2026). docs/agents/files.md#links-to-a-file
create table file_links (
  area_id text not null references areas (id),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'), -- SHA-256 of what stands in the address. The address itself is kept nowhere
  run_id text not null,
  file_id text not null,
  request_key text not null,                       -- the call of the run that has given it
  connection text not null,                        -- to whom: its name in the package,
  account text not null,                           -- and the connection of the area behind it
  made_at timestamptz not null,
  ends_at timestamptz not null,
  opened int not null default 0 check (opened >= 0), -- how often
  primary key (area_id, digest),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);
create index file_links_run_idx on file_links (area_id, run_id);
create index file_links_ends_idx on file_links (area_id, ends_at);

grant select, insert, update, delete on file_links to nexgile_agents;
alter table file_links enable row level security;
alter table file_links force row level security;
create policy one_area on file_links
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
