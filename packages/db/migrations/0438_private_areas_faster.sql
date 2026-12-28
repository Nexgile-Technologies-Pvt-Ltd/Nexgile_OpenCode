-- KNW-3 (#1942): the policy `private_area` of 0429, as fast as it can be for everybody else (docs/adr/0036-private-areas.md).
--
-- What hangs on a file or a document was shown with a look at that row, and PostgreSQL planned the row's own policies again for each
-- table a statement names: a list of 50 files took a fifth longer. A function answers it now, which is planned once and asked for a row
-- only while the organisation has an area that is shut to the reader. The rule is the same.

-- Whether this file is in a private area that is shut to the reader of this transaction. False for every other file, and for null.
create function private_file_shut(p_file uuid) returns boolean
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from public.knowledge_files f where f.id = p_file and public.private_area_shut(f.project_id))
$$;

-- The same of a document.
create function private_document_shut(p_document uuid) returns boolean
language sql stable parallel safe security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from public.spec_documents d where d.id = p_document and public.private_area_shut(d.project_id))
$$;

revoke all on function private_file_shut(uuid) from public;
revoke all on function private_document_shut(uuid) from public;
grant execute on function private_file_shut(uuid) to nexgile_app;
grant execute on function private_document_shut(uuid) to nexgile_app;

do $$
declare t text;
begin
  foreach t in array array[
    'knowledge_versions', 'knowledge_version_texts', 'knowledge_parts', 'knowledge_pages', 'knowledge_passages', 'knowledge_chapters', 'knowledge_fingerprints',
    'knowledge_picture_descriptions', 'knowledge_similar_files', 'knowledge_reads', 'knowledge_links', 'knowledge_recordings', 'knowledge_recording_parts', 'program_given_files'
  ] loop
    execute format('alter policy private_area on %I using ((select public.private_areas_open()) or not public.private_file_shut(file_id))', t);
  end loop;
  foreach t in array array[
    'spec_document_updates', 'spec_document_snapshots', 'spec_doc_clients', 'spec_collab_tickets', 'spec_document_link_checks', 'spec_document_link_repository_checks',
    'document_restricted_sources', 'document_mark_removals'
  ] loop
    execute format('alter policy private_area on %I using ((select public.private_areas_open()) or not public.private_document_shut(document_id))', t);
  end loop;
end $$;
alter policy private_area_other on knowledge_similar_files using ((select public.private_areas_open()) or not public.private_file_shut(other_id));
