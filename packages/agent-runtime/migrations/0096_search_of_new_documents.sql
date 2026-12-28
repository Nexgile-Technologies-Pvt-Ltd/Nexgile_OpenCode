-- 0096_search_of_new_documents: a search right after many documents came is as fast as later (KBS-2, #1995).
--
-- Until PostgreSQL has counted a table again, which takes a minute or more, it believes that a shelf with thousands of new documents is nearly
-- empty. Then it read the whole shelf once for each part that a word had found: seconds for 3,000 documents, and minutes for 100,000. Written this
-- way, the condition on the shelf cannot lead it to the documents any more. It finds each document by its id, and looks at its shelf there.

create or replace function parts_with_words(p_shelf uuid, p_edition int, p_asked text[], p_most int) returns table (asked int, document_id uuid, number int, length int)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp set enable_seqscan = off as $$
declare
  a text := area_of_transaction();
begin
  for i in 1 .. coalesce(cardinality(p_asked), 0) loop
    return query
      with found as materialized (select p.area_id, p.document_id, p.number, p.length from search_parts p where p.words @@ p_asked[i]::tsquery)
      select i, f.document_id, f.number, f.length from found f join search_documents d on d.area_id = f.area_id and d.id = f.document_id
      where d.area_id = a and coalesce(d.shelf_id = p_shelf, false) and d.editions @> p_edition
      limit p_most;
  end loop;
end
$$;

create or replace function parts_with_words_for(p_shelf uuid, p_edition int, p_asked text[], p_most int, p_readers text[]) returns table (asked int, document_id uuid, number int, length int)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp set enable_seqscan = off as $$
declare
  a text := area_of_transaction();
begin
  for i in 1 .. coalesce(cardinality(p_asked), 0) loop
    return query
      with found as materialized (select p.area_id, p.document_id, p.number, p.length from search_parts p where p.words @@ p_asked[i]::tsquery)
      select i, f.document_id, f.number, f.length from found f join search_documents d on d.area_id = f.area_id and d.id = f.document_id
      where d.area_id = a and coalesce(d.shelf_id = p_shelf, false) and d.editions @> p_edition and (d.readers is null or d.readers && p_readers)
      limit p_most;
  end loop;
end
$$;
