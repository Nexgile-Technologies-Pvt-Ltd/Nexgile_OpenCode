/**
 * The rows of a role on a part of a project (SGN-7): who has one, on which features. What such a role shows is worked out in
 * the database (`area_documents_of` and the functions beside it, migration `project_areas`), and nowhere else.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_AREA_LIMITS, type SpecArea, type SpecAreaMember, type SpecProjectPartPerson, type SpecsAreaRole } from '@nexgile/platform-client'
import { uuidArray } from '../guests/store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

interface MemberRow {
  userId: string
  displayName: string | null
  role: SpecsAreaRole
  areas: SpecArea[]
  addedBy: string | null
  addedAt: Date
  updatedAt: Date
}

const MEMBER = (tx: OrgTx) => tx.fragment`
  select a.user_id as "userId", left(u.display_name, 200) as "displayName", a.role, a.added_by as "addedBy", a.created_at as "addedAt", a.updated_at as "updatedAt",
    coalesce((select jsonb_agg(jsonb_build_object('documentId', d.id, 'title', d.title) order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id)
      from spec_project_area_features f join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null
      where f.org_id = a.org_id and f.project_id = a.project_id and f.user_id = a.user_id), '[]') as areas
  from spec_project_area_members a join users u on u.id = a.user_id`

const memberJson = (r: MemberRow): SpecAreaMember => ({ ...r, addedAt: r.addedAt.toISOString(), updatedAt: r.updatedAt.toISOString() })

/** Everybody with a role on parts of the project, by name. */
export async function listAreaMembers(tx: OrgTx, projectId: string): Promise<SpecAreaMember[]> {
  const rows = await tx.named('specs.areas.list')<MemberRow>`${MEMBER(tx)} where a.org_id = ${tx.orgId} and a.project_id = ${projectId} order by ${nameOrder(tx, tx.fragment`u.display_name`)} nulls last, a.user_id`
  return rows.map(memberJson)
}

/** Whom the project's lists of people name beside its members. Somebody with a part themselves reads no other. */
export async function peopleWithParts(tx: OrgTx, projectId: string): Promise<SpecProjectPartPerson[]> {
  const rows = await tx.named('specs.areas.people')<SpecProjectPartPerson & { gone: boolean }>`
    select a.user_id as "userId", left(u.display_name, 200) as "displayName", a.role, u.deleted_at is not null as gone
    from spec_project_area_members a join spec_projects p on p.org_id = a.org_id and p.id = a.project_id and p.visibility = 'private' join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} order by ${nameOrder(tx, tx.fragment`u.display_name`)} nulls last, a.user_id limit ${SPECS_AREA_LIMITS.membersPerProject}`
  return rows.map(({ gone, ...one }) => (gone ? { ...one, accountDeleted: true } : one))
}

export async function readAreaMember(tx: OrgTx, projectId: string, userId: string): Promise<SpecAreaMember | null> {
  const rows = await tx.named('specs.areas.read')<MemberRow>`${MEMBER(tx)} where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.user_id = ${userId}`
  return rows[0] ? memberJson(rows[0]) : null
}

/** The areas of a person that are live features, as they see them in the project (`areas` of the project's answer). */
export async function areasOf(tx: OrgTx, projectId: string, userId: string): Promise<SpecArea[]> {
  return tx.named('specs.areas.of')<SpecArea>`
    select d.id as "documentId", d.title from spec_project_area_features f join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.user_id = ${userId} order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id`
}

/** Which of `ids` are live features of the project. */
export async function liveFeatures(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Set<string>> {
  const rows = await tx.named('specs.areas.features')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and deleted_at is null and id = any (${uuidArray(ids)}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

export async function writeAreaMember(tx: OrgTx, m: { projectId: string; userId: string; role: SpecsAreaRole; documentIds: readonly string[]; by: string; at: Date }): Promise<void> {
  await tx.named('specs.areas.put')`
    insert into spec_project_area_members (org_id, project_id, user_id, role, added_by, created_at, updated_at)
    values (${tx.orgId}, ${m.projectId}, ${m.userId}, ${m.role}, ${m.by}, ${m.at}, ${m.at})
    on conflict (project_id, user_id) do update set role = excluded.role, updated_at = excluded.updated_at`
  await tx.named('specs.areas.put_features')`
    delete from spec_project_area_features where org_id = ${tx.orgId} and project_id = ${m.projectId} and user_id = ${m.userId} and document_id <> all (${uuidArray(m.documentIds)}::uuid[])`
  await tx.named('specs.areas.put_features')`
    insert into spec_project_area_features (org_id, project_id, user_id, document_id)
    select ${tx.orgId}, ${m.projectId}, ${m.userId}, id from unnest(${uuidArray(m.documentIds)}::uuid[]) as t(id) on conflict do nothing`
}

/** Takes the role away; false when there was none. */
export async function deleteAreaMember(tx: OrgTx, projectId: string, userId: string): Promise<boolean> {
  const rows = await tx.named('specs.areas.remove')<{ id: string }>`
    delete from spec_project_area_members where org_id = ${tx.orgId} and project_id = ${projectId} and user_id = ${userId} returning user_id as id`
  return rows.length > 0
}

export async function countAreaMembers(tx: OrgTx, projectId: string): Promise<number> {
  const rows = await tx.named('specs.areas.count')<{ count: number }>`select count(*)::int as count from spec_project_area_members where org_id = ${tx.orgId} and project_id = ${projectId}`
  return rows[0]?.count ?? 0
}

export interface AreaReaderRow {
  documentId: string
  userId: string
  displayName: string | null
  guestDomain: string | null
  areaId: string
  areaTitle: string
}

/** Who sees each of these features of the project because of an area, by name (`area_readers_of`). */
export async function areaReaders(tx: OrgTx, projectId: string, documentIds: readonly string[]): Promise<AreaReaderRow[]> {
  return tx.named('specs.areas.readers')<AreaReaderRow>`
    select r.document_id as "documentId", r.user_id as "userId", left(u.display_name, 200) as "displayName", r.guest_domain as "guestDomain", r.area_id as "areaId", a.title as "areaTitle"
    from area_readers_of(${uuidArray(documentIds)}::uuid[]) r
    join spec_documents a on a.org_id = ${tx.orgId} and a.id = r.area_id and a.project_id = ${projectId}
    join users u on u.id = r.user_id
    order by r.document_id, ${nameOrder(tx, tx.fragment`u.display_name`)} nulls last, r.user_id, ${nameOrder(tx, tx.fragment`a.title`)}, a.id`
}

/** Whether anybody has a role on a part of the project only: a member, or a guest with everything under a feature. */
export async function hasParts(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.areas.has_parts')<{ found: boolean }>`
    select exists (select 1 from spec_project_area_members where org_id = ${tx.orgId} and project_id = ${projectId})
      or exists (select 1 from org_guest_grants where org_id = ${tx.orgId} and project_id = ${projectId} and with_area and ended_at is null) as found`
  return row?.found === true
}
