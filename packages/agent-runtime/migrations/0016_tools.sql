-- 0016_tools: the tools of MCP servers as they were seen, so that a tool that changes is noticed, and its owner can read the old and the
-- new text side by side (GTW-6, #1383).

-- What a server said about a tool, once for each digest. The texts are from outside: they are data and never an instruction.
create table tool_versions (
  area_id text not null references areas (id),
  connection text not null,
  tool text not null,
  digest text not null check (digest ~ '^sha256:[0-9a-f]{64}$'),
  definition jsonb not null,                       -- name, title, description, both schemas and the hints
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  primary key (area_id, connection, tool, digest)
);

-- An entry of a package whose tool is not the pinned one. It is open until the server gives the pinned one again or the owner of the
-- entry confirms the new one, and a confirmed row stays: it is what the entry may use beside its pinned tool.
create table tool_changes (
  area_id text not null references areas (id),
  package text not null,
  entry text not null,                             -- 'read/<id>' or 'action/<id>'
  pinned_digest text not null,
  seen_digest text not null,                       -- empty for 'gone', 'twice' and 'unusable', which nobody can confirm
  kind text not null check (kind in ('changed', 'gone', 'twice', 'unusable')),
  connection text not null,
  tool text not null,
  owner text not null,                             -- a role, or 'person:' and a name, as the package says
  seen_at timestamptz not null,
  confirmed_by text,
  confirmed_at timestamptz,
  primary key (area_id, package, entry, pinned_digest, seen_digest),
  check ((confirmed_by is null) = (confirmed_at is null)),
  check (kind = 'changed' or confirmed_by is null),
  check ((kind = 'changed') = (seen_digest <> ''))
);
create unique index tool_changes_open_idx on tool_changes (area_id, package, entry) where confirmed_by is null;
create index tool_changes_confirmed_idx on tool_changes (area_id, connection, tool, pinned_digest) where confirmed_by is not null;

-- When the tools of a connection were looked at. Several programs share it, so that one of them looks.
create table tool_looks (
  area_id text not null references areas (id),
  connection text not null,
  started_at timestamptz not null,
  ok_at timestamptz,                               -- the last look that gave a list
  failures int not null default 0 check (failures >= 0), -- since then
  primary key (area_id, connection)
);

grant select, insert, update on tool_versions, tool_changes, tool_looks to nexgile_agents;
grant delete on tool_changes to nexgile_agents;

do $$
declare
  t text;
begin
  foreach t in array array['tool_versions', 'tool_changes', 'tool_looks'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, t);
  end loop;
end
$$;
