-- 0125_usage: what the agents of an area cost each day, for whom and for which cost centre, kept for years and also when the runs are deleted
-- (OBS-3, #2049). docs/agents/usage.md
--
-- As with the budgets, a trigger counts in the transaction that writes the call of a model or of a tool into the record. So the sums are never
-- others than those of the record, nothing is missing or there twice after a program was killed, and an older program beside this one counts as
-- well. Nothing is counted in an area without a row in `usage_areas`: the program writes it when the area has the part for the first time.

-- To which cost centre a run belongs. It is decided when the run begins and never again, so a month that is over stays as it was.
alter table runs add column cost_centre text;

-- A key that can read what agents cost, and do nothing else
alter table access_keys drop constraint access_keys_role_check;
alter table access_keys add constraint access_keys_role_check check (role in ('builder', 'approver', 'operator', 'auditor', 'administrator', 'worker', 'agent', 'caller', 'costs'));

create table usage_areas (
  area_id text primary key references areas (id),
  time_zone text not null,                         -- in which a day begins and ends from now on
  -- what the record has from before this moment is not counted yet. The program counts it from the newest to the oldest, beside its work. Null: nothing is left
  left_before timestamptz,
  by_person boolean not null default true,         -- false: nobody can say later which person it was
  -- as in the settings: { "all": ["4711"], "groups": [["service-team", "4711"]], "field": ["order", "cost_centre"], "otherwise": "4711" }
  centres jsonb not null default '{}' check (jsonb_typeof(centres) = 'object'),
  gone int not null default 0                      -- how many people have left: "Gone: person 41"
);

-- For whom and for what. One for each that there was, however many days it has.
create table usage_lines (
  area_id text not null references areas (id),
  id bigint not null generated always as identity,
  payer_kind text not null check (payer_kind in ('person', 'key', 'gone', 'people', 'nobody')), -- `people`: the area does not say who. `nobody`: a time, an event or a test began it
  payer text not null,                             -- the id of the person or of the access key; of somebody who has left, a number; else empty
  package text not null,
  workflow text not null,
  release_id text not null,
  agent text not null,                             -- empty: a step of the workflow used the tool
  connection text not null,                        -- empty, as the model: no model was asked before the tool
  model text not null,
  cost_centre text not null,                       -- empty: none
  primary key (area_id, id),
  unique (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre)
);

create table usage_days (
  area_id text not null,
  day date not null,
  line bigint not null,
  part smallint not null,                          -- one of eight rows that belong together, so that runs side by side do not wait for each other
  calls int not null default 0,                    -- of models
  calls_without_price int not null default 0,
  tokens_in bigint not null default 0,             -- with those of the cache
  tokens_cached bigint not null default 0,         -- of these, those that came from the cache
  tokens_out bigint not null default 0,
  tools int not null default 0,                    -- how often a tool was asked for
  usd numeric not null default 0,                  -- as in the record, to the last digit
  -- Runs that asked a model, each counted with its first call: of the month, of the day, and of the month with this agent, with this model, and with both.
  -- So the sum over any lines of a month is the number of the runs, and no run is counted twice.
  runs int not null default 0,
  day_runs int not null default 0,
  agent_runs int not null default 0,
  model_runs int not null default 0,
  both_runs int not null default 0,
  primary key (area_id, day, line, part),
  foreign key (area_id, line) references usage_lines (area_id, id)
) with (fillfactor = 80);
create index usage_days_line_idx on usage_days (area_id, line);

-- With what a run was counted already. It goes when the month is over.
create table usage_runs (
  area_id text not null,
  run_id text not null,
  last_day date not null,
  seen text[] not null,                            -- '2026-12', '2026-12-28', '2026-12 a letter-reader', …
  primary key (area_id, run_id),
  foreign key (area_id, run_id) references runs (area_id, id)
) with (fillfactor = 80);

-- Who has left, for the runs that still work in their name. It goes when the month is over, and then nobody can say any more who person 41 was.
create table usage_gone (
  area_id text not null references areas (id),
  person_id text not null references people (id) on delete cascade,
  number int not null,
  at timestamptz not null,
  primary key (area_id, person_id)
);

grant select, insert, update on usage_areas to nexgile_agents;
grant select, insert, update, delete on usage_lines, usage_days, usage_runs, usage_gone to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['usage_areas', 'usage_lines', 'usage_days', 'usage_runs', 'usage_gone'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

-- Whoever counts one call holds this together with the others, and whoever changes many days at once has it alone.
create function hold_usage(p_area text, alone boolean) returns void language plpgsql as $$
begin
  if alone then perform pg_advisory_xact_lock(hashtextextended('usage:' || p_area, 0));
  else perform pg_advisory_xact_lock_shared(hashtextextended('usage:' || p_area, 0));
  end if;
end
$$;

-- The cost centre of a run that begins: what its case says, when the settings know it; that of the first group of the person that has one; that of
-- the area. Null: none, or the area is not counted.
create function cost_centre_of(p_area text, p_person text, p_input jsonb) returns text language plpgsql stable as $$
declare
  rules jsonb;
  said text;
begin
  select centres into rules from usage_areas where area_id = p_area;
  if rules is null then return null; end if;
  if rules ? 'field' then
    said := p_input #>> array(select jsonb_array_elements_text(rules -> 'field'));
    if said is not null and rules -> 'all' ? said then return said; end if;
  end if;
  if p_person is not null and rules ? 'groups' then
    select one.value ->> 1 into said from jsonb_array_elements(rules -> 'groups') with ordinality one (value, place)
      where one.value ->> 0 = any ((select groups from sign_ins where person_id = p_person order by checked_at desc limit 1)::text[]) order by one.place limit 1;
    if said is not null then return said; end if;
  end if;
  return rules ->> 'otherwise';
end
$$;

-- For whom a run counts: the person in whose name it acts, else the program that began it, else nobody.
create function usage_payer(p_area text, p_run text, p_by_person boolean, out kind text, out payer text) language plpgsql stable as $$
declare
  whose record;
begin
  select * into whose from payer_of_run(p_area, first_run_of(p_area, p_run));
  if whose.person_id is not null then
    if not p_by_person then
      kind := 'people'; payer := '';
    else
      select 'gone', g.number::text into kind, payer from usage_gone g where g.area_id = p_area and g.person_id = whose.person_id;
      if not found then kind := 'person'; payer := whose.person_id; end if;
    end if;
  elsif whose.access_key is not null then kind := 'key'; payer := whose.access_key;
  else kind := 'nobody'; payer := '';
  end if;
end
$$;

-- Counts what one agent of a run has used with one model on one day. A run is counted with its first call of the month, of the day, and so on.
create function count_usage(p_area text, p_run text, p_day date, p_agent text, p_connection text, p_model text,
  p_calls int, p_without_price int, p_in bigint, p_cached bigint, p_out bigint, p_tools int, p_usd numeric) returns void language plpgsql as $$
declare
  r record;
  whose record;
  found_line bigint;
  month constant text := to_char(p_day, 'YYYY-MM');
  -- in the order of the five columns
  marks constant text[] := array[month, to_char(p_day, 'YYYY-MM-DD'), month || ' a ' || p_agent, month || ' m ' || p_connection || '/' || p_model, month || ' b ' || p_agent || ' ' || p_connection || '/' || p_model];
  known text[] := '{}';
  is_new boolean[] := array[false, false, false, false, false];
begin
  select package, workflow, release_id, coalesce(cost_centre, '') as centre into r from runs where area_id = p_area and id = p_run;
  if not found then return; end if;
  select * into whose from usage_payer(p_area, p_run, (select by_person from usage_areas where area_id = p_area));
  if p_calls > 0 then
    -- whoever writes an event of a run holds its row, so two of its calls never count both as its first
    select seen into known from usage_runs where area_id = p_area and run_id = p_run;
    known := coalesce(known, '{}');
    is_new := array(select one.mark <> all (known) from unnest(marks) with ordinality one (mark, place) order by one.place);
    if true = any (is_new) then
      known := known || array(select one.mark from unnest(marks) one (mark) where one.mark <> all (known));
      insert into usage_runs as u (area_id, run_id, last_day, seen) values (p_area, p_run, p_day, known)
        on conflict (area_id, run_id) do update set last_day = greatest(u.last_day, excluded.last_day), seen = excluded.seen;
    end if;
  end if;
  loop
    select id into found_line from usage_lines where area_id = p_area and payer_kind = whose.kind and payer = whose.payer and package = r.package and workflow = r.workflow
      and release_id = r.release_id and agent = p_agent and connection = p_connection and model = p_model and cost_centre = r.centre;
    exit when found;
    insert into usage_lines (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre)
      values (p_area, whose.kind, whose.payer, r.package, r.workflow, r.release_id, p_agent, p_connection, p_model, r.centre)
      on conflict (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre) do nothing returning id into found_line;
    exit when found;
  end loop;
  insert into usage_days as d (area_id, day, line, part, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs)
    values (p_area, p_day, found_line, budget_part(p_run), p_calls, p_without_price, p_in, p_cached, p_out, p_tools, p_usd, is_new[1]::int, is_new[2]::int, is_new[3]::int, is_new[4]::int, is_new[5]::int)
    on conflict (area_id, day, line, part) do update set calls = d.calls + excluded.calls, calls_without_price = d.calls_without_price + excluded.calls_without_price,
      tokens_in = d.tokens_in + excluded.tokens_in, tokens_cached = d.tokens_cached + excluded.tokens_cached, tokens_out = d.tokens_out + excluded.tokens_out, tools = d.tools + excluded.tools, usd = d.usd + excluded.usd,
      runs = d.runs + excluded.runs, day_runs = d.day_runs + excluded.day_runs, agent_runs = d.agent_runs + excluded.agent_runs, model_runs = d.model_runs + excluded.model_runs, both_runs = d.both_runs + excluded.both_runs;
end
$$;

-- What an event of the record says about use. For a tool, the model is the one that the agent asked last before it.
create function usage_of_event(e run_events, out agent text, out connection text, out model text, out calls int, out without_price int, out tokens_in bigint, out tokens_cached bigint, out tokens_out bigint, out tools int, out usd numeric)
language plpgsql stable as $$
begin
  agent := case when e.actor_kind = 'agent' then coalesce(e.actor_id, '') else '' end;
  if e.type = 'model.called' then
    connection := coalesce(e.details #>> '{model,connection}', ''); model := coalesce(e.details #>> '{model,model}', '');
    calls := 1; tools := 0;
    tokens_cached := coalesce((e.details #>> '{usage,cacheRead}')::bigint, 0);
    tokens_in := coalesce((e.details #>> '{usage,input}')::bigint, 0) + tokens_cached + coalesce((e.details #>> '{usage,cacheWrite}')::bigint, 0);
    tokens_out := coalesce((e.details #>> '{usage,output}')::bigint, 0);
    usd := coalesce((e.details ->> 'costUsd')::numeric, 0);
    -- a call that never came to an answer has no tokens, and no price is missing
    without_price := (e.details ->> 'costUsd' is null and e.details #>> '{usage,output}' is not null)::int;
  else
    if agent <> '' then
      select b.details #>> '{model,connection}', b.details #>> '{model,model}' into connection, model from run_events b
        where b.area_id = e.area_id and b.run_id = e.run_id and b.number < e.number and b.number >= e.number - 1000 and b.type = 'model.called' and b.actor_id = e.actor_id order by b.number desc limit 1;
    end if;
    connection := coalesce(connection, ''); model := coalesce(model, '');
    calls := 0; without_price := 0; tokens_in := 0; tokens_cached := 0; tokens_out := 0; tools := 1; usd := 0;
  end if;
end
$$;

create function note_usage() returns trigger language plpgsql as $$
declare
  counted usage_areas;
  use record;
begin
  perform hold_usage(new.area_id, false);
  select * into counted from usage_areas where area_id = new.area_id;
  -- what is from before is counted later, with everything else from that time
  if not found or new.at < counted.left_before then return null; end if;
  select * into use from usage_of_event(new);
  perform count_usage(new.area_id, new.run_id, (new.at at time zone counted.time_zone)::date, use.agent, use.connection, use.model,
    use.calls, use.without_price, use.tokens_in, use.tokens_cached, use.tokens_out, use.tools, use.usd);
  return null;
end
$$;
create trigger run_events_usage after insert on run_events for each row when (new.type in ('model.called', 'action.asked', 'code.asked')) execute function note_usage();

-- From this moment on, everything that the area uses is counted, and what the record has from before is left to `count_old_usage`. False: it was so already.
create function begin_usage(p_area text, p_zone text, p_at timestamptz) returns boolean language plpgsql as $$
declare
  last_at timestamptz;
begin
  perform hold_usage(p_area, true);
  if exists (select 1 from usage_areas where area_id = p_area) then return false; end if;
  -- the clock of the program that wrote the last event can be a little ahead of this one
  select at into last_at from run_events where area_id = p_area order by at desc limit 1;
  insert into usage_areas (area_id, time_zone, left_before) values (p_area, p_zone, case when last_at is not null then greatest(p_at, last_at + interval '1 microsecond') end);
  return true;
end
$$;

-- Counts the newest events of those that are left, some thousand at a time, and nothing from before `p_from`. True: there is more.
create function count_old_usage(p_area text, p_from timestamptz, p_most int) returns boolean language plpgsql as $$
declare
  counted usage_areas;
  since timestamptz;
  one record;
begin
  perform hold_usage(p_area, true);
  select * into counted from usage_areas where area_id = p_area;
  if not found or counted.left_before is null then return false; end if;
  select min(at) into since from (select e.at from run_events e where e.area_id = p_area and e.type in ('model.called', 'action.asked', 'code.asked') and e.at >= p_from and e.at < counted.left_before order by e.at desc limit p_most) newest;
  if since is null then
    update usage_areas set left_before = null where area_id = p_area;
    return false;
  end if;
  for one in
    select e.run_id, (e.at at time zone counted.time_zone)::date as day, u.agent, u.connection, u.model, sum(u.calls)::int as calls, sum(u.without_price)::int as without_price,
        sum(u.tokens_in)::bigint as tokens_in, sum(u.tokens_cached)::bigint as tokens_cached, sum(u.tokens_out)::bigint as tokens_out, sum(u.tools)::int as tools, sum(u.usd) as usd
      from run_events e cross join lateral usage_of_event(e) u
      where e.area_id = p_area and e.type in ('model.called', 'action.asked', 'code.asked') and e.at >= since and e.at < counted.left_before
      group by 1, 2, 3, 4, 5 order by 1, 2, 3, 4, 5
  loop
    perform count_usage(p_area, one.run_id, one.day, one.agent, one.connection, one.model, one.calls, one.without_price, one.tokens_in, one.tokens_cached, one.tokens_out, one.tools, one.usd);
  end loop;
  update usage_areas set left_before = since where area_id = p_area;
  return true;
end
$$;

-- These lines are for somebody else from now on: for one of a kind, or for all of it. Lines that become the same are one afterwards. Hold everything before.
create function move_usage(p_area text, p_kind text, p_payer text, p_new_kind text, p_new_payer text) returns void language plpgsql as $$
declare
  one usage_lines;
  other bigint;
begin
  for one in select * from usage_lines where area_id = p_area and payer_kind = p_kind and (p_payer is null or payer = p_payer) order by id loop
    select id into other from usage_lines l where l.area_id = p_area and l.payer_kind = p_new_kind and l.payer = p_new_payer and l.package = one.package and l.workflow = one.workflow and l.release_id = one.release_id
      and l.agent = one.agent and l.connection = one.connection and l.model = one.model and l.cost_centre = one.cost_centre;
    if not found then
      update usage_lines set payer_kind = p_new_kind, payer = p_new_payer where area_id = p_area and id = one.id;
    else
      insert into usage_days as d (area_id, day, line, part, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs)
        select area_id, day, other, part, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs from usage_days where area_id = p_area and line = one.id
        on conflict (area_id, day, line, part) do update set calls = d.calls + excluded.calls, calls_without_price = d.calls_without_price + excluded.calls_without_price,
          tokens_in = d.tokens_in + excluded.tokens_in, tokens_cached = d.tokens_cached + excluded.tokens_cached, tokens_out = d.tokens_out + excluded.tokens_out, tools = d.tools + excluded.tools, usd = d.usd + excluded.usd,
          runs = d.runs + excluded.runs, day_runs = d.day_runs + excluded.day_runs, agent_runs = d.agent_runs + excluded.agent_runs, model_runs = d.model_runs + excluded.model_runs, both_runs = d.both_runs + excluded.both_runs;
      delete from usage_days where area_id = p_area and line = one.id;
      delete from usage_lines where area_id = p_area and id = one.id;
    end if;
  end loop;
end
$$;

-- Somebody has left the area: their lines are those of a number from now on, and so is what still works in their name this month.
create function forget_usage_person(p_area text, p_person text, p_at timestamptz) returns int language plpgsql as $$
declare
  given int;
begin
  perform hold_usage(p_area, true);
  select number into given from usage_gone where area_id = p_area and person_id = p_person;
  if not found then
    update usage_areas set gone = gone + 1 where area_id = p_area returning gone into given;
    if not found then return null; end if;
    insert into usage_gone (area_id, person_id, number, at) values (p_area, p_person, given, p_at);
  end if;
  perform move_usage(p_area, 'person', p_person, 'gone', given::text);
  return given;
end
$$;

-- What the settings say about who is named, and about cost centres. When people are not named any more, what there is about them becomes one line.
create function set_usage_rules(p_area text, p_by_person boolean, p_centres jsonb) returns void language plpgsql as $$
begin
  if exists (select 1 from usage_areas where area_id = p_area and by_person = p_by_person and centres = p_centres) then return; end if;
  perform hold_usage(p_area, true);
  update usage_areas set by_person = p_by_person, centres = p_centres where area_id = p_area;
  if not p_by_person then
    perform move_usage(p_area, 'person', null, 'people', '');
    perform move_usage(p_area, 'gone', null, 'people', '');
  end if;
end
$$;
