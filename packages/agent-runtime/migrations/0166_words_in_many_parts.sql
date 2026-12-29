-- 0166_words_in_many_parts: a search by words in a million parts takes a fifth of a second (KBS, #1964).
--
-- So far each word of a question was looked up by itself, and PostgreSQL read all parts that have it, also when that were nearly all of a million
-- parts: such a word took a tenth of a second and said nothing. Now the program asks for a rough number first. The parts with one of the rare words
-- are counted and put into an order in here, all of them, and only the best of these are looked at for the frequent words.
-- The functions of 0078, 0092 and 0107 stay for the programs of the version before, which may still work beside the new ones.

-- About how many parts have what is asked for, by what PostgreSQL knows of the table: it reads nothing. A guess, for choosing the way of a search.
-- It counts the parts of all areas, because PostgreSQL does: whoever calls this must not show it to anybody.
-- PostgreSQL allows no `explain` in a function that says it is stable.
create function guess_parts_with_words(p_asked text[]) returns float8[]
language plpgsql volatile security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  a text := area_of_transaction();
  said json;
  guesses float8[] := '{}';
begin
  for i in 1 .. coalesce(cardinality(p_asked), 0) loop
    execute format('explain (format json) select 1 from search_parts p where p.words @@ %L::tsquery and p.area_id = %L', p_asked[i], a) into said;
    guesses := guesses || (said -> 0 -> 'Plan' ->> 'Plan Rows')::float8;
  end loop;
  return guesses;
end
$$;
revoke all on function guess_parts_with_words(text[]) from public;
grant execute on function guess_parts_with_words(text[]) to nexgile_agents;

-- The best parts of these documents for a question, the best first, and at most `p_take`.
--   p_few         a search for each word that few parts have: all of its parts are counted, up to `p_cap`
--   p_parts       how many parts there are, for how much a word says (`rarityOf` in search/words.ts)
--   p_often       a search for each word that is in very many parts, and in `p_says` how much it says. Nobody reads all of those parts: the best
--                 `p_look` by the rare words are looked at for them.
--   p_with        a search for the frequent words that say something, all at once, or null. The parts that have them and the rare words are looked
--                 at too, so that none is missed because so many others have the rare words.
--   p_together    when fewer than `p_enough` parts have a rare word, searches for several of the frequent ones at once. They are asked one after
--                 another until there are enough, so the ones that say the most come first. After three of them a fifth is enough: whoever may read
--                 little of a large shelf would wait for all of them.
--   p_whole       searches of which each says more than all words by themselves, such as a code
--   p_one_by_one  the documents have so few parts that all of them are read, and no index is asked
-- `counts` has the number of parts for each of `p_few`, and `candidates` how many there were to choose from.
-- `coalesce`: the index of the words is the only way to the parts. PostgreSQL would read all parts of a small area, and with each of them its words.
-- `is true`: it keeps the documents in one table in the memory then, and stops as soon as it has enough, whatever it believes of their number.
-- `strip` brings the words of a part into the memory once for all searches. They have no places in the text that could be lost.
create function best_parts_with_words(
  p_documents uuid[], p_few text[], p_cap int, p_parts int, p_often text[], p_says float8[], p_with text, p_together text[], p_enough int, p_whole text[], p_look int, p_take int, p_one_by_one boolean
) returns table (document_id uuid, number int, candidates int, counts int[])
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp set enable_seqscan = off set jit = off set work_mem = '64MB' as $$
#variable_conflict use_column
declare
  a text := area_of_transaction();
  documents uuid[] := '{}';
  numbers int[] := '{}';
  total int;
  of_words int[];
  few_say float8[];
  whole_says float8;
  more text[] := '{}';
  more_documents uuid[];
  more_numbers int[];
  seen int;
begin
  if coalesce(cardinality(p_documents), 0) = 0 then return; end if;

  with d as materialized (select u.id from unnest(p_documents) u (id)),
  asked as materialized (select q.one::tsquery as one, q.i::int as i, q.i <= cardinality(p_few) as is_word from unnest(p_few || p_whole) with ordinality q (one, i)),
  among as materialized (
    select f.document_id, f.number, f.words from d cross join lateral (
      select p.document_id, p.number, strip(p.words) as words from search_parts p where p.area_id = a and p.document_id = d.id offset 0) f
    where p_one_by_one),
  hits as materialized (
    select q.i, q.is_word, f.document_id, f.number from asked q cross join lateral (
      select p.document_id, p.number from search_parts p where p.words @@ q.one and coalesce(p.area_id = a, false) and (p.document_id in (select d.id from d)) is true limit p_cap + 1) f
    where not p_one_by_one
    union all
    select q.i, q.is_word, p.document_id, p.number from asked q join among p on p.words @@ q.one),
  counted as materialized (
    select g.i, coalesce(c.c, 0) as c from generate_series(1, cardinality(p_few)) g (i) left join (select h.i, count(*)::int as c from hits h where h.is_word group by h.i) c on c.i = g.i),
  said as materialized (select c.i, c.c, ln(1 + (greatest(p_parts, c.c) - c.c + 0.5) / (c.c + 0.5))::float8 as says from counted c),
  everything as materialized (
    select array_agg(s.c order by s.i) as counts, array_agg(s.says order by s.i) as few_say, 1 + coalesce(sum(s.says), 0) + coalesce((select sum(x) from unnest(p_says) x), 0) as whole_says from said s),
  scored as (
    select h.document_id, h.number, sum(coalesce(s.says, e.whole_says)) as score from hits h cross join everything e left join said s on h.is_word and s.i = h.i group by h.document_id, h.number),
  best as (
    select s.document_id, s.number, count(*) over () as many from scored s
    -- rounded, because the same numbers in another order can give another last digit
    order by round(s.score * 1e6) desc, s.document_id, s.number limit case when cardinality(p_often) > 0 then p_look else p_take end)
  select coalesce(b.documents, '{}'), coalesce(b.numbers, '{}'), coalesce(b.many, 0), e.counts, e.few_say, e.whole_says into documents, numbers, total, of_words, few_say, whole_says
  from everything e cross join (select array_agg(b.document_id) as documents, array_agg(b.number) as numbers, max(b.many)::int as many from best b) b;

  if total > p_take and p_with is not null then
    -- those with every rare word that there is, and then those with any of them
    more := array(select format('(%s) & %s', string_agg(w.one, j.sign), p_with) from (values (1, ' & '), (2, ' | ')) j (n, sign)
      cross join (select u.one from unnest(p_few, of_words) u (one, c) where u.c > 0) w group by j.n, j.sign order by j.n);
  elsif total < p_enough then
    more := p_together;
  end if;
  seen := case when total < p_enough then total else 0 end;
  for i in 1 .. cardinality(more) loop
    select array_agg(f.document_id), array_agg(f.number) into more_documents, more_numbers from (
      select p.document_id, p.number from search_parts p
      where p.words @@ more[i]::tsquery and coalesce(p.area_id = a, false) and (p.document_id in (select u.id from unnest(p_documents) u (id))) is true limit p_enough) f;
    continue when more_documents is null;
    select array_agg(x.d order by x.d, x.n), array_agg(x.n order by x.d, x.n) into documents, numbers from (select u.d, u.n from unnest(documents, numbers) u (d, n) union select u.d, u.n from unnest(more_documents, more_numbers) u (d, n)) x;
    seen := case when total < p_enough then cardinality(documents) else seen + cardinality(more_documents) end;
    exit when seen >= case when i < 3 then p_enough else p_enough / 5 end;
  end loop;
  total := greatest(total, cardinality(documents));

  if cardinality(p_often) = 0 or cardinality(documents) <= p_take then
    -- they are in their order already, or all of them are taken and nobody has to choose
    return query select u.d, u.n, total, of_words from unnest(documents, numbers) with ordinality u (d, n, place) order by u.place limit p_take;
    return;
  end if;
  return query
    select b.d, b.n, total, of_words from unnest(documents, numbers) b (d, n)
    cross join lateral (select strip(p.words) as words from search_parts p where p.area_id = a and p.document_id = b.d and p.number = b.n offset 0) w
    cross join lateral (select sum(o.says) as score from (
      select u.one, u.says from unnest(p_few || p_often, few_say || p_says) u (one, says) union all select u.one, whole_says from unnest(p_whole) u (one)) o where w.words @@ o.one::tsquery) s
    order by round(s.score * 1e6) desc nulls last, b.d, b.n limit p_take;
end
$$;
revoke all on function best_parts_with_words(uuid[], text[], int, int, text[], float8[], text, text[], int, text[], int, int, boolean) from public;
grant execute on function best_parts_with_words(uuid[], text[], int, int, text[], float8[], text, text[], int, text[], int, int, boolean) to nexgile_agents;
