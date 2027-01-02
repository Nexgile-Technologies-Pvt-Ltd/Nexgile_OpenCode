-- 0305_keys_in_brackets: an action whose key field begins with a bracket and is no list, such as the sign of a hidden value "[iban 1 kfzqt]" or the subject "[EXT] Order 4711",
-- was refused: "A check could not be made" (#2215). PostgreSQL works out the parts of a `case` that it can while it plans, also one that the question before it rules out, so
-- `numbers_of` of 0286 read such a text as JSON in the first uses of each connection. The question and the reading are two steps now, and such a text is one of its own.
create or replace function numbers_of(p_key jsonb, p_output jsonb) returns setof text language plpgsql stable parallel safe set search_path = public, pg_temp set jit = off as $$
declare
  k text;
  whole jsonb;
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
    whole := to_jsonb(k);
    if left(k, 1) in ('[', '{') and pg_input_is_valid(k, 'jsonb') then whole := k::jsonb; end if;
    for v in select * from jsonb_path_query(whole, 'strict $.**') loop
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
