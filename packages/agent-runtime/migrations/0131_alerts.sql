-- 0131_alerts: somebody is told when agents fail, cost too much or get worse (OBS-4, #2050). docs/agents/alerts.md
--
-- Which alerts an area has stands in its settings (`alerts.<name>`). Here is what they found, whom they told, and the secrets of the ways that lead
-- outside. No text of a case is in any of these tables: only names of agents, connections, budgets and roles, and numbers.

-- One row from the moment at which an alert sees its cause until it is over. One that was over before anybody had to be told goes at once
create table alert_times (
  area_id text not null references areas (id),
  id text not null,
  alert text not null,                             -- `alerts.<alert>` of the settings
  about jsonb not null check (jsonb_typeof(about) = 'object'), -- what it is about, by its names. One row at a time for each
  asked jsonb not null check (jsonb_typeof(asked) = 'object'), -- the question of the settings that was asked last: its kind and its numbers
  found jsonb not null check (jsonb_typeof(found) = 'object'), -- the numbers that were found last
  since timestamptz not null,                      -- when the cause began
  seen_at timestamptz not null,                    -- when it was seen last
  opened_at timestamptz,                           -- null: it has not lasted long enough yet
  fine_since timestamptz,                          -- the cause is gone, and it is not over yet, because it could come back at once
  calm_minutes int not null default 5,             -- so long the cause has to be gone. Longer for one that came back
  telling int not null default 0,                  -- how often it was told
  again_at timestamptz,                            -- when it is told again, unless somebody takes it
  taken_by text references people (id),
  taken_at timestamptz,
  over_at timestamptz,
  over_why text check (over_why in ('fine', 'off', 'removed')),
  end_told boolean not null default false,
  primary key (area_id, id),
  check ((over_at is null) = (over_why is null)),
  check ((taken_by is null) = (taken_at is null)),
  check (over_at is null or opened_at is not null)
);
create unique index alert_times_now_idx on alert_times (area_id, alert, about) where over_at is null;
create index alert_times_list_idx on alert_times (area_id, opened_at desc, id desc) where opened_at is not null;
create index alert_times_last_idx on alert_times (area_id, alert, opened_at desc) where opened_at is not null;

-- What was told, to whom, and what became of it. An email has a row for each person
create table alert_messages (
  area_id text not null,
  id text not null,                                -- the same for each try: a receiver knows a second one by it
  time_id text not null,
  kind text not null check (kind in ('open', 'again', 'over')),
  telling int not null,                            -- those of one telling belong together
  way text not null,                               -- which way of the alert it is: its kind and a digest of its address. `last`: the administrators, when no way worked
  place int not null,                              -- of the way in the settings
  by text not null check (by in ('email', 'teams', 'slack', 'webhook')),
  target text not null,                            -- the address of the webhook, the name of the chat, or an address of an email that belongs to no person here
  person_id text references people (id),
  says jsonb not null check (jsonb_typeof(says) = 'object'),
  state text not null check (state in ('waits', 'sent', 'failed', 'not_needed')),
  tries int not null default 0,
  next_at timestamptz,
  taken_until timestamptz,                         -- a program sends it until then
  status int,                                      -- the number of the last answer over HTTP
  code text,                                       -- why the last try failed, as a word. Never what the other side said
  created_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, time_id) references alert_times (area_id, id) on delete cascade,
  check ((next_at is not null) = (state = 'waits')),
  check ((ended_at is null) = (state = 'waits'))
);
-- However many programs tell the same at the same moment, each one hears it once
create unique index alert_messages_once_idx on alert_messages (area_id, time_id, telling, way, coalesce(person_id, target));
create index alert_messages_due_idx on alert_messages (area_id, next_at) where state = 'waits';

-- The address of a chat, which is a secret as a whole, and what signs the calls of a webhook. Encrypted, as every secret
create table alert_secrets (
  area_id text not null references areas (id),
  alert text not null,
  way text not null,
  number int not null,
  ciphertext bytea not null,
  key_id text not null,
  good_until timestamptz,                          -- another one holds since then, and this one too until this time
  changed_by text not null references people (id),
  changed_at timestamptz not null,
  primary key (area_id, alert, way, number)
);
create unique index alert_secrets_now_idx on alert_secrets (area_id, alert, way) where good_until is null;

-- When the alerts of an area were looked at. Of several programs one does it, and none writes down what it has read before another one looked
create table alert_rounds (
  area_id text primary key references areas (id),
  looked_at timestamptz not null
);

-- When a connection is asked next whether it answers. Of several programs one asks
create table alert_looks (
  area_id text not null,
  connection text not null,
  look_at timestamptz not null,
  primary key (area_id, connection),
  foreign key (area_id, connection) references connections (area_id, name) on delete cascade
);

grant select, insert, update on alert_times, alert_messages, alert_secrets, alert_rounds, alert_looks to nexgile_agents;
grant delete on alert_times, alert_secrets to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['alert_times', 'alert_messages', 'alert_secrets', 'alert_rounds', 'alert_looks'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;
