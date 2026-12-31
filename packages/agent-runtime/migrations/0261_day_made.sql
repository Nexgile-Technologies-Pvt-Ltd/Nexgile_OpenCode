-- KNW-9: when a document of a knowledge base was made where it comes from, beside when it was changed: newer ones can count more in a search. Null: nobody has said it.
alter table knowledge_items add column made_on timestamptz;
-- When its file was last changed on the computer of whoever brought it: it counts only when nobody, and nothing in the file, says when the document was changed
alter table knowledge_items add column file_changed_on timestamptz;
-- A measurement of several bases as one can also ask with other weights of the age: `{"days": 400, "floor": 0.3, "day": "changed", "field": null}`, or null for "the age does not count"
alter table knowledge_group_measurements add column ages jsonb not null default '[]';
-- The place of the first right part with each of them, in the same order. Null in it: it was not among those that an agent gets
alter table knowledge_group_measured add column by_age jsonb;

-- The parts for the words of a question (0166), and now in the same look also the best ones of the documents that are not old yet: `p_newer`, up to `p_take_newer` of all `p_take`.
-- Null: the age of a document does not count, and everything is as it was.
create function best_parts_with_words(
  p_documents uuid[], p_few text[], p_cap int, p_parts int, p_often text[], p_says float8[], p_with text, p_together text[], p_enough int, p_whole text[], p_look int, p_take int, p_one_by_one boolean, p_newer uuid[], p_take_newer int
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
  many_newer constant int := coalesce(p_take_newer, 0);
  most constant int := case when cardinality(p_often) > 0 then p_look else p_take end;
  most_newer constant int := case when cardinality(p_often) > 0 then 2 * many_newer else many_newer end;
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
  scored as materialized (
    select h.document_id, h.number, sum(coalesce(s.says, e.whole_says)) as score from hits h cross join everything e left join said s on h.is_word and s.i = h.i group by h.document_id, h.number),
  -- rounded, because the same numbers in another order can give another last digit
  best as (select s.document_id, s.number, row_number() over (order by s.score desc, s.document_id, s.number) as place from (
    select s.document_id, s.number, round(s.score * 1e6) as score from scored s order by 3 desc, 1, 2 limit most) s),
  -- of all that count the lowest weight the best ones are among these. Of the newer ones, a good one can stand behind any number of old ones
  newer as (select s.document_id, s.number from scored s where most_newer > 0 and s.document_id in (select u.id from unnest(p_newer) u (id))
    order by round(s.score * 1e6) desc, s.document_id, s.number limit most_newer),
  many as (select count(*)::int as many from scored),
  chosen as (
    select b.document_id, b.number, b.place from best b cross join many m where m.many <= most or b.place <= most - most_newer
    union all select n.document_id, n.number, null from newer n cross join many m where m.many > most and not exists (select 1 from best b where b.document_id = n.document_id and b.number = n.number and b.place <= most - most_newer))
  select coalesce(c.documents, '{}'), coalesce(c.numbers, '{}'), m.many, e.counts, e.few_say, e.whole_says into documents, numbers, total, of_words, few_say, whole_says
  from everything e cross join many m cross join (select array_agg(c.document_id order by c.place, c.document_id, c.number) as documents, array_agg(c.number order by c.place, c.document_id, c.number) as numbers from chosen c) c;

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
  -- these came in no order, so newer ones are asked for by themselves when only a few are among them
  if many_newer > 0 and cardinality(more) > 0 and (select count(*) from unnest(documents) u (id) where u.id in (select n.id from unnest(p_newer) n (id))) < many_newer then
    select array_agg(x.d order by x.d, x.n), array_agg(x.n order by x.d, x.n) into documents, numbers from (select u.d, u.n from unnest(documents, numbers) u (d, n) union (
      select p.document_id, p.number from search_parts p
      where p.words @@ (select string_agg(format('(%s)', u.one), ' | ') from unnest(more) u (one))::tsquery and coalesce(p.area_id = a, false) and (p.document_id in (select u.id from unnest(p_newer) u (id))) is true limit p_enough)) x;
  end if;
  total := greatest(total, cardinality(documents));

  if cardinality(p_often) = 0 or cardinality(documents) <= p_take then
    -- they are in their order already, or all of them are taken and nobody has to choose
    return query select u.d, u.n, total, of_words from unnest(documents, numbers) with ordinality u (d, n, place) order by u.place limit p_take;
    return;
  end if;
  return query
    with ordered as materialized (
      select b.d, b.n, round(s.score * 1e6) as score from unnest(documents, numbers) b (d, n)
      cross join lateral (select strip(p.words) as words from search_parts p where p.area_id = a and p.document_id = b.d and p.number = b.n offset 0) w
      cross join lateral (select sum(o.says) as score from (
        select u.one, u.says from unnest(p_few || p_often, few_say || p_says) u (one, says) union all select u.one, whole_says from unnest(p_whole) u (one)) o where w.words @@ o.one::tsquery) s),
    best as (select o.d, o.n from ordered o order by o.score desc nulls last, o.d, o.n limit p_take - many_newer),
    newer as (select o.d, o.n from ordered o where many_newer > 0 and o.d in (select u.id from unnest(p_newer) u (id)) and not exists (select 1 from best b where b.d = o.d and b.n = o.n) order by o.score desc nulls last, o.d, o.n limit many_newer)
    select b.d, b.n, total, of_words from best b union all select n.d, n.n, total, of_words from newer n;
end
$$;
revoke all on function best_parts_with_words(uuid[], text[], int, int, text[], float8[], text, text[], int, text[], int, int, boolean, uuid[], int) from public;
grant execute on function best_parts_with_words(uuid[], text[], int, int, text[], float8[], text, text[], int, text[], int, int, boolean, uuid[], int) to nexgile_agents;
-- For the program of before, as long as it still runs beside the new one
create or replace function best_parts_with_words(
  p_documents uuid[], p_few text[], p_cap int, p_parts int, p_often text[], p_says float8[], p_with text, p_together text[], p_enough int, p_whole text[], p_look int, p_take int, p_one_by_one boolean
) returns table (document_id uuid, number int, candidates int, counts int[])
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select * from public.best_parts_with_words(p_documents, p_few, p_cap, p_parts, p_often, p_says, p_with, p_together, p_enough, p_whole, p_look, p_take, p_one_by_one, null, 0)
$$;
