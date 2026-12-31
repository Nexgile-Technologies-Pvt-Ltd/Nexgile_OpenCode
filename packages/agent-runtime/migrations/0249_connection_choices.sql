-- 0249_connection_choices: one agent and several accounts at the same system (TOL-2, #2151). The start of a run says which one.

-- `{ "supplier": { "key": "south", "connection": "mcp-south" } }`: for a connection as the package calls it, the choice of the area with which the run
-- works, and the connection of the area behind it. It is written once, with the run, and never changed. Null: there was nothing to choose.
alter table runs add column connections jsonb check (jsonb_typeof(connections) = 'object');

-- What a server offers is compared for each choice: when the server behind one of them has another tool, the runs with the others go on. A table beside
-- `tool_changes`, so that a program of before this change, which works beside a newer one during an update, never meets two rows for one entry.
create table tool_changes_of_choices (
  area_id text not null references areas (id),
  package text not null,
  entry text not null,                             -- 'read/<id>' or 'action/<id>'
  account text not null check (account <> ''),     -- the connection of the area behind the choice
  pinned_digest text not null,
  seen_digest text not null,                       -- empty for 'gone', 'twice' and 'unusable', which nobody can confirm
  kind text not null check (kind in ('changed', 'gone', 'twice', 'unusable')),
  connection text not null,                        -- as the package calls it
  tool text not null,
  owner text not null,
  seen_at timestamptz not null,
  confirmed_by text,
  confirmed_at timestamptz,
  primary key (area_id, package, entry, account, pinned_digest, seen_digest),
  check ((confirmed_by is null) = (confirmed_at is null)),
  check (kind = 'changed' or confirmed_by is null),
  check ((kind = 'changed') = (seen_digest <> ''))
);
create unique index tool_changes_of_choices_open_idx on tool_changes_of_choices (area_id, package, entry, account) where confirmed_by is null;
create index tool_changes_of_choices_account_idx on tool_changes_of_choices (area_id, account, tool, pinned_digest);

grant select, insert, update, delete on tool_changes_of_choices to nexgile_agents;
alter table tool_changes_of_choices enable row level security;
alter table tool_changes_of_choices force row level security;
create policy one_area on tool_changes_of_choices
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
