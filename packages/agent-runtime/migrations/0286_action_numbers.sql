-- 0286_action_numbers: from a number in the other system back to the run (#2215). Somebody at the customer stands before an order, a booking or a ticket over there and asks who did this.
-- `action_attempts.receipt` was for that and nothing ever filled it. What an action is found by stands here: the key fields, the numbers in its answer, and the key against
-- repeats that the system got. A function picks them, so the older version of the program, which knows nothing of it, fills this too. docs/agents/console.md#from-a-number-in-another-system

-- One spelling for what is kept and for what somebody looks for: small letters, no signs that nobody sees, and a number of digits alone without "#" and without the zeros that some
-- systems show in front of it and others do not.
create function number_to_find(p_text text) returns text language sql stable parallel safe set search_path = public, pg_temp as $$
  select case when t ~ '^#?[0-9]+$' then coalesce(nullif(ltrim(t, '#0'), ''), '0') else t end
  from (select read_name(case when getdatabaseencoding() = 'UTF8' then regexp_replace(p_text, '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]', '', 'g') else p_text end) as t) spelled
$$;

-- What of an action somebody can have in hand: each of its key fields that has a digit, and what looks like a number in the first two levels of its answer. No amounts, days and
-- times, no address of a person, no telephone number and nothing secret. Null: this is none. `p_field` is null for a key field, which the package has named as a number already.
create function number_in(p_text text, p_field text) returns text language plpgsql stable parallel safe set search_path = public, pg_temp as $$
declare
  n text;
  is_named boolean;
begin
  if p_text !~ '[[:digit:]]' or length(p_text) > 200 then return null; end if;
  n := number_to_find(p_text);
  if n !~ '[0-9]' or (n like '%@%' and n not like '<%>') or n like 'sha256:%' or n ~ '^\[.* .*\]$' or n ~ '^[0-9]{4}-[0-9]{2}(-[0-9]{2}([t ].*)?)?$' then return null; end if;
  if p_field is not null then
    if n ~ '\s' or p_field ~ '([a-z](At|On|Until|Since|By|Ms)|(^|_)(at|on|until|since|by|ms))$'
      or p_field ~* '(phone|mobile|telefon|fax|mail|iban|bic|card|birth|birthday|password|secret|token|signature|hash|digest|etag|checksum|version|revision|amount|betrag|cents|net|gross|total|price|sum|balance|cost|tax|fee|rate|percent|quantity|menge|count|size|bytes|length|limit|page|offset|cursor|time|date|datum|seconds|minutes|hours|days|year|month|week|day)s?$'
    then return null; end if;
    is_named := p_field ~ '(^|[_ -])([iI][dD]s?|[nN][oOrR]|[nN]um|[kK]ey|[rR]ef|[sS]id|[uU]uid|[gG]uid)$' or p_field ~ '[a-z0-9](I[dD]s?|N[or]|Num|Keys?|Refs?|Sid|Uuid|Guid)$'
      or p_field ~* '(numbers?|nummern?|references?|receipts?|beleg|ticket|incident|invoice|order|booking|document)$';
    if is_named then return n; end if;
    if length(n) < (case when n ~ '^[0-9]+$' then 6 else 3 end) then return null; end if;
  end if;
  return case when n !~ '^[+-]?[0-9.,'']*[.,][0-9]{1,2}$' then n end;
end
$$;

-- All of one action, the key fields first. Of an answer with very many, the first ones.
create function numbers_of(p_key jsonb, p_output jsonb) returns setof text language plpgsql stable parallel safe set search_path = public, pg_temp set jit = off as $$
declare
  k text;
  kv jsonb;
  v jsonb;
  n text;
  field text;
  is_named boolean;
  path jsonpath;
  found_ones text[] := '{}';
begin
  for k in select * from jsonb_array_elements_text(case when jsonb_typeof(p_key) = 'array' then p_key else '[]' end) loop
    -- a key field can be a list or a group
    for v in select * from jsonb_path_query(case when left(k, 1) in ('[', '{') and pg_input_is_valid(k, 'jsonb') then k::jsonb when left(k, 1) not in ('[', '{') then to_jsonb(k) end, 'strict $.**') loop
      continue when jsonb_typeof(v) not in ('string', 'number');
      n := number_in(v #>> '{}', null);
      if n is not null and n <> all (found_ones) then found_ones := found_ones || n; end if;
    end loop;
  end loop;
  if jsonb_typeof(p_output) = 'string' then
    n := number_in(p_output #>> '{}', '');
    if n is not null and n <> all (found_ones) then found_ones := found_ones || n; end if;
  elsif jsonb_typeof(p_output) in ('object', 'array') then
    -- its own fields, those of a thing in it, and only then those of the things in a list, which can be many
    foreach path in array array['$[*] ? (@.type() == "object").keyvalue()', 'strict $.* ? (@.type() == "object").keyvalue()', '$[*] ? (@.type() == "object").*[*] ? (@.type() == "object").keyvalue()']::jsonpath[] loop
      for kv in select * from jsonb_path_query(p_output, path, silent => true) limit 2000 loop
        exit when cardinality(found_ones) >= 30;
        for v in select * from jsonb_path_query(kv -> 'value', '$[*]') limit 30 loop
          continue when jsonb_typeof(v) not in ('string', 'number');
          n := number_in(v #>> '{}', kv ->> 'key');
          if n is not null and n <> all (found_ones) then found_ones := found_ones || n; end if;
        end loop;
      end loop;
    end loop;
  end if;
  return query select unnest(found_ones[1:30]);
end
$$;

create table action_numbers (
  area_id text not null,
  number text not null,
  run_id text not null,
  attempt_id text not null,
  primary key (area_id, number, run_id, attempt_id),
  foreign key (area_id, attempt_id) references action_attempts (area_id, id) on delete cascade
);
create index action_numbers_attempt_idx on action_numbers (area_id, attempt_id);

grant select, insert, delete on action_numbers to nexgile_agents;

alter table action_numbers enable row level security;
alter table action_numbers force row level security;
create policy one_area on action_numbers
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

create function keep_action_numbers() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  -- its values were deleted, by whichever version of the program, and nothing that comes later brings them back
  if tg_op = 'UPDATE' and new.key_fields = '[]' and new.input_canonical = '' then
    delete from action_numbers where area_id = new.area_id and attempt_id = new.id;
    return null;
  end if;
  insert into action_numbers (area_id, number, run_id, attempt_id)
    select new.area_id, n, new.run_id, new.id from (select numbers_of(new.key_fields, new.output) as n union select 'nxg-' || left(new.key, 40)) numbers
    on conflict do nothing;
  return null;
end
$$;
create trigger action_has_numbers after insert on action_attempts for each row execute function keep_action_numbers();
create trigger action_got_numbers after update on action_attempts for each row
  when (new.output is distinct from old.output or new.key_fields is distinct from old.key_fields or (old.ended_at is null and new.ended_at is not null)) execute function keep_action_numbers();
