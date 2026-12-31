-- 0217_checks_for_programs: programs with a model of their own ask before and after (GRD-6, #2184). docs/agents/checks-for-programs.md

-- What the signs of a talk of such a program stand for, as one locked piece. Its time is chosen by the policy, and then it is deleted.
create table guard_maps (
  area_id text not null references areas (id),
  id text not null check (id ~ '^map_[a-z0-9]{32}$'),
  by_whom text not null check (length(by_whom) between 1 and 200), -- access_key:… or person:…: nobody else can go on with it
  talk text,                                       -- keyed: finds the talk by the name that the program has for it, and does not show it
  ciphertext bytea not null,
  key_id text not null,
  made_at timestamptz not null,
  until timestamptz not null,
  primary key (area_id, id)
);
create unique index guard_maps_talk_idx on guard_maps (area_id, by_whom, talk) where talk is not null;
create index guard_maps_until_idx on guard_maps (area_id, until);
create index guard_maps_key_idx on guard_maps (area_id, key_id, id);
grant select, insert, update, delete on guard_maps to nexgile_agents;

-- One row for each call, and no text of it: what was asked, what came of it, and what was found by kind, rule and number.
create table guard_calls (
  area_id text not null references areas (id),
  id uuid not null,                                -- begins with its time
  at timestamptz not null,
  by_kind text not null check (by_kind in ('access_key', 'person')),
  by_id text not null,
  kind text not null check (kind in ('prompt', 'tool_call', 'tool_answer', 'reply', 'restore')),
  is_piece boolean not null default false,         -- the beginning of a reply that a model was still writing
  policies text[] not null,                        -- shop@4
  result text not null check (result in ('go_on', 'changed', 'ask_a_person', 'blocked')),
  found jsonb not null,
  gaps text[] not null default '{}',
  chars int not null check (chars >= 0),
  took_ms int not null check (took_ms >= 0),
  yes_by text,                                     -- who said yes in the program, by the name that the program has for them
  cost_usd numeric(20, 9) not null default 0,      -- of the models that were asked
  primary key (area_id, id)
);
create index guard_calls_by_idx on guard_calls (area_id, by_id, id desc);
grant select, insert, delete on guard_calls to nexgile_agents;

-- The sums of a day, in the time zone of the area. They stay when the rows of the calls go. `took` is a step of a scale of times, for the middle one.
create table guard_days (
  area_id text not null references areas (id),
  day date not null,
  by_kind text not null check (by_kind in ('access_key', 'person')),
  by_id text not null,
  policies text not null,                          -- shop@4,finance@1
  kind text not null,
  result text not null,
  took smallint not null,
  calls bigint not null check (calls > 0),
  found bigint not null check (found >= 0),        -- calls in which something was found
  cost_usd numeric(20, 9) not null default 0,
  primary key (area_id, day, by_id, policies, kind, result, took)
);
grant select, insert, update, delete on guard_days to nexgile_agents;

-- What was found on a day, by kind and rule, and never a word of a text.
create table guard_day_finds (
  area_id text not null references areas (id),
  day date not null,
  by_id text not null,
  policies text not null,
  what text not null,                              -- value, order, harm, tool …
  kind text not null,                              -- iban, violence, more_than …
  name text not null,                              -- of the rule, the topic, the server or the policy. Empty: it has none
  rule text not null,
  severity text not null,
  calls bigint not null check (calls > 0),
  times bigint not null check (times > 0),
  primary key (area_id, day, by_id, policies, what, kind, name, rule, severity)
);
grant select, insert, update, delete on guard_day_finds to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['guard_maps', 'guard_calls', 'guard_days', 'guard_day_finds'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($p$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$p$, named);
  end loop;
end $$;

-- The key of a program that only asks for these checks: which policies it may name, and how often it may ask in a minute.
alter table access_keys drop constraint access_keys_role_check;
alter table access_keys add constraint access_keys_role_check check (role in ('builder', 'approver', 'operator', 'auditor', 'administrator', 'worker', 'agent', 'caller', 'costs', 'memory', 'guard'));
alter table access_keys add column guard jsonb;
alter table access_keys add constraint access_keys_guard_check check ((role = 'guard') = (guard is not null));
