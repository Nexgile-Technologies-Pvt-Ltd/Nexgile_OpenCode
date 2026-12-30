-- DPH-6 (#2241): how complete a page is, for a guest who was given it (docs/specs/features.md#how-complete-a-page-is,
-- apps/platform-api/src/specs/requirement-cases/states.ts).
--
-- A guest reads no row of requirement_case_states, requirement_case_lists or spec_projects: their transaction shows them their own documents
-- only (docs/adr/0025-guests.md), so every case of the page looked to them as if nobody had checked it. This function answers for one of
-- their documents, and with no row for any other: the language and the lists its cases come from, and how each case stands. Not who said it,
-- why, or in which comment: members wrote that to each other, and nobody told them that a guest reads along.
--
-- It writes nothing and opens no table. Expand only.
create function guest_requirement_cases(p_document uuid) returns table (settings jsonb, own jsonb, organisation jsonb, states jsonb)
language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object('requirementsStandard', jsonb_build_object('language', p.settings #> '{requirementsStandard,language}')), own.entries, org.entries,
    coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'anchor', s.anchor, 'caseId', s.case_id, 'state', s.state, 'criteria', s.criteria, 'reason', '', 'threadId', null, 'source', s.source,
        'textSha', s.text_sha, 'byName', null, 'at', to_char(s.decided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by s.decided_at desc, s.id desc)
      from public.requirement_case_states s where s.org_id = p.org_id and s.document_id = g.document_id and s.anchor_gone_at is null), '[]'::jsonb)
  from public.guest_documents() g
  join public.spec_projects p on p.id = g.project_id
  left join public.requirement_case_lists own on own.org_id = p.org_id and own.project_id = p.id
  left join public.requirement_case_lists org on org.org_id = p.org_id and org.project_id is null
  where g.document_id = p_document
$$;
revoke all on function guest_requirement_cases(uuid) from public;
grant execute on function guest_requirement_cases(uuid) to nexgile_app;
