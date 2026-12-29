-- QAL-1 (#1954): somebody with whom one document of a private project is shared, and who has no role on the project, has the notices about that document in
-- their inbox (docs/cloud/notifications.md). Since 0532_projects_left.sql the inbox leaves out what belongs to a project that is shut to them, and with it
-- went the notice that the document is shared with them. What came while they had a role and is about this document they can open again too.
--
-- Expand only: a new function.

-- The documents that are shared with a person, in the transaction of a person, which has no organisation: for the list of their notifications. By
-- organisation, so that `spec_document_shares_user_idx` finds them.
create function spec_documents_shared_with(p_user uuid) returns table (org_id uuid, document_id uuid)
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
  select s.org_id, s.document_id
  from public.memberships m join public.spec_document_shares s on s.org_id = m.org_id and s.user_id = m.user_id
  join public.spec_documents d on d.org_id = s.org_id and d.id = s.document_id
  where m.user_id = p_user and d.deleted_at is null
$$;
revoke all on function spec_documents_shared_with(uuid) from public;
grant execute on function spec_documents_shared_with(uuid) to nexgile_app;
