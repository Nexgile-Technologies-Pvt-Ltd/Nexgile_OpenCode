/**
 * "What can this person see?" (SGN-7): for the project's Owners and Admins, worked out by the same functions of the database
 * that filter what the person is shown (`area_documents_of` and those beside it), so the page cannot say something else than
 * what they get.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_AREA_LIMITS, type SpecPersonSees } from '@nexgile/platform-client'
import { guestProjectRole } from '../../authz/guest.ts'
import { ApiError } from '../../http/errors.ts'
import { areaRoleOf, effectiveAccess, findLiveProject } from '../authz.ts'
import { areasOf } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const NAMED = SPECS_AREA_LIMITS.namedPerKind

interface Row {
  id: string
  title: string
  total: number
}
const some = <T extends Row>(rows: readonly T[]) => ({ count: rows[0]?.total ?? 0, items: rows.map(({ total: _total, ...r }) => r) })
const NONE = { count: 0, items: [] }

export async function personSees(tx: OrgTx, projectId: string, userId: string): Promise<SpecPersonSees> {
  const project = await findLiveProject(tx, projectId)
  if (project?.kind !== 'project') throw new ApiError('not_found')
  const [person] = await tx.named('specs.areas.sees_person')<{ displayName: string | null }>`
    select left(u.display_name, 200) as "displayName" from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = ${userId}`
  if (!person) return guestSees(tx, projectId, userId)
  const shared = some(
    await tx.named('specs.areas.sees_shared')<Row & { kind: SpecPersonSees['shared']['items'][number]['kind'] }>`
      select d.id, d.title, d.kind, count(*) over ()::int as total from spec_document_shares s
      join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.deleted_at is null
      left join specs sp on sp.org_id = d.org_id and sp.id = d.spec_id
      where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.user_id = ${userId} and (d.spec_id is null or sp.deleted_at is null)
      order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit ${NAMED}`,
  )
  const base = { userId, displayName: person.displayName, areas: [], features: NONE, specs: NONE, documents: shared.count, shared, workItems: 0, testCases: 0, knowledgeFiles: NONE }

  const { role } = await effectiveAccess(tx, { userId }, project)
  if (role) return { ...base, sees: 'project', role, documents: 0, shared: NONE }
  const areaRole = await areaRoleOf(tx, userId, project)
  if (!areaRole) return { ...base, sees: shared.count > 0 ? 'documents' : 'nothing', role: null }

  const features = await tx.named('specs.areas.sees_features')<Row>`
    select d.id, d.title, count(*) over ()::int as total from area_documents_of(${userId}) a join spec_documents d on d.org_id = ${tx.orgId} and d.id = a.document_id and d.kind = 'feature'
    where a.project_id = ${projectId} and a.spec_id is null order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit ${NAMED}`
  const specs = await tx.named('specs.areas.sees_specs')<Row & { slug: string }>`
    select s.id, s.title, s.slug, count(*) over ()::int as total from area_specs_of(${userId}) a join specs s on s.org_id = ${tx.orgId} and s.id = a.spec_id
    where a.project_id = ${projectId} order by ${nameOrder(tx, tx.fragment`s.title`)}, s.id limit ${NAMED}`
  const files = await tx.named('specs.areas.sees_files')<Row>`
    select f.id, f.name as title, count(*) over ()::int as total from area_files_of(${userId}) a
    join knowledge_files f on f.org_id = ${tx.orgId} and f.id = a.file_id and f.status <> 'deleted' and f.id <> all ((select hidden_knowledge_files_of(${userId}))::uuid[])
    where a.project_id = ${projectId} order by ${nameOrder(tx, tx.fragment`f.name`)}, f.id limit ${NAMED}`
  const [counts] = await tx.named('specs.areas.sees_counts')<{ documents: number; workItems: number; testCases: number }>`
    select
      (select count(distinct x.id)::int from (
        select a.document_id as id from area_documents_of(${userId}) a where a.project_id = ${projectId} and a.spec_id is not null
        union select s.document_id from spec_document_shares s join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.deleted_at is null
          where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.user_id = ${userId}) x) as documents,
      (select count(*)::int from area_items_of(${userId}) a where a.project_id = ${projectId}) as "workItems",
      (select count(*)::int from area_cases_of(${userId}) a join test_cases c on c.org_id = ${tx.orgId} and c.id = a.case_id and c.deleted_at is null where a.project_id = ${projectId}) as "testCases"`
  return {
    ...base,
    sees: 'areas',
    role: areaRole,
    areas: await areasOf(tx, projectId, userId),
    features: some(features),
    specs: some(specs),
    documents: counts?.documents ?? 0,
    workItems: counts?.workItems ?? 0,
    testCases: counts?.testCases ?? 0,
    knowledgeFiles: some(files),
  }
}

/** The same for a guest of the organisation (SGN-2): what they were given in this project, by the function that shows it to them. */
async function guestSees(tx: OrgTx, projectId: string, userId: string): Promise<SpecPersonSees> {
  const [guest] = await tx.named('specs.areas.sees_guest')<{ displayName: string | null }>`
    select left(u.display_name, 200) as "displayName" from guest_stay(${userId}) g join users u on u.id = g.user_id`
  if (!guest) throw new ApiError('not_found')
  // SGN-10: a role on all of it
  const role = await guestProjectRole(tx, userId, projectId)
  if (role) return { userId, displayName: guest.displayName, sees: 'project', role, areas: [], features: NONE, specs: NONE, documents: 0, shared: NONE, workItems: 0, testCases: 0, knowledgeFiles: NONE }
  const areas = await tx.named('specs.areas.sees_guest_areas')<{ documentId: string; title: string }>`
    select d.id as "documentId", d.title from guest_stay(${userId}) g
    join org_guest_grants gr on gr.org_id = g.org_id and gr.guest_id = g.guest_id and gr.with_area and gr.ended_at is null and gr.paused_at is null and gr.ends_at > now() and gr.project_id = ${projectId}
    join spec_documents d on d.org_id = gr.org_id and d.id = gr.document_id and d.deleted_at is null
    order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit ${SPECS_AREA_LIMITS.areasPerMember}`
  const theirs = tx.fragment`guest_documents(${userId}) g join spec_documents d on d.org_id = ${tx.orgId} and d.id = g.document_id where g.project_id = ${projectId}`
  // a specification they see all of, as one; what else they see, as documents
  const whole = tx.fragment`(select d.spec_id from ${theirs} and d.spec_id is not null group by d.spec_id
    having count(*) = (select count(*) from spec_documents x where x.org_id = ${tx.orgId} and x.spec_id = d.spec_id and x.deleted_at is null))`
  const under = tx.fragment`(select r.document_id from area_readers_of(array(select x.id from spec_documents x where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.kind = 'feature' and x.deleted_at is null)) r where r.user_id = ${userId})`
  const features = await tx.named('specs.areas.sees_guest_features')<Row>`
    select d.id, d.title, count(*) over ()::int as total from ${theirs} and d.id in ${under} order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit ${NAMED}`
  const specs = await tx.named('specs.areas.sees_guest_specs')<Row & { slug: string }>`
    select s.id, s.title, s.slug, count(*) over ()::int as total from specs s where s.org_id = ${tx.orgId} and s.id in ${whole} order by ${nameOrder(tx, tx.fragment`s.title`)}, s.id limit ${NAMED}`
  const shared = await tx.named('specs.areas.sees_guest_shared')<Row & { kind: SpecPersonSees['shared']['items'][number]['kind'] }>`
    select d.id, d.title, d.kind, count(*) over ()::int as total from ${theirs} and (d.spec_id is null or d.spec_id not in ${whole}) and d.id not in ${under} order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit ${NAMED}`
  const [counts] = await tx.named('specs.areas.sees_guest_counts')<{ documents: number }>`select count(*)::int as documents from ${theirs} and d.id not in ${under}`
  return {
    userId,
    displayName: guest.displayName,
    sees: areas.length > 0 ? 'areas' : shared.length > 0 || specs.length > 0 ? 'documents' : 'nothing',
    // each access has its own
    role: null,
    areas,
    features: some(features),
    specs: some(specs),
    documents: counts?.documents ?? 0,
    shared: some(shared),
    workItems: 0,
    testCases: 0,
    knowledgeFiles: NONE,
  }
}
