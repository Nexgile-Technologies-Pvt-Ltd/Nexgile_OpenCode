-- KB-3 (#734): knowledge notes as documents, edited, commented on and versioned in SPC-03's editor like a project's
-- other documents, and still found and read as knowledge (apps/platform-api/src/knowledge/documents.ts).
--
-- - `spec_documents.kind` gains `knowledge`: a project-level document (no spec, a `name`) that is one note's text.
-- - `knowledge_files.document_id`: the document a note's text lives in from KB-3 on. Null for an uploaded file, and
--   for a note written before KB-3 until it is first opened (it becomes a document then, its text unchanged, its
--   history starting there). Deleting the note deletes its document.
-- - `spec_projects.kind`: a spec document belongs to a project, and the organisation's own knowledge has none. Its
--   notes' documents live in the organisation's knowledge project (`org_knowledge`, at most one per organisation,
--   made when the first is needed), which no list, search or count shows and whose only routes are its documents'
--   (apps/platform-api/src/specs/authz.ts). Every member of the organisation reads them; its owners and admins edit.
--
--   It has no members (nobody's project role reaches it; the organisation role decides), so the deferred check of
--   0012 that a new project has an owner skips it.
--
-- Additive: the new columns are nullable or have a constant default (no row is rewritten), the two checks only
-- widen, and the owner check only skips a kind the code before this release never makes, so that code keeps working.
-- The kind check (0098's, with SSK-1's `skill`) allows every row the old one did, so, as 0098 does, it is added
-- `not valid` (no scan under the table's lock) and validated afterwards.

alter table spec_documents drop constraint if exists spec_documents_kind_check;
alter table spec_documents
  add constraint spec_documents_kind_check
  check (kind in ('requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design', 'skill', 'knowledge')) not valid;
alter table spec_documents validate constraint spec_documents_kind_check;

alter table spec_projects add column kind text not null default 'project' check (kind in ('project', 'org_knowledge'));

-- 0012's check, for projects of people only
create or replace function spec_project_created_with_owner() returns trigger language plpgsql as $$
begin
  if new.kind = 'project'
     and exists (select 1 from spec_projects p where p.id = new.id)
     and not exists (select 1 from spec_project_members m where m.project_id = new.id and m.role = 'owner') then
    raise exception 'a spec project needs at least one owner' using errcode = 'NX001';
  end if;
  return null;
end
$$;

alter table knowledge_files
  add column document_id uuid,
  add constraint knowledge_files_document_note_check check (document_id is null or kind = 'note'),
  add constraint knowledge_files_document_fkey foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id);
-- Their unique indexes (one knowledge project per organisation, one note per document) are built concurrently in 0106.
