/**
 * KNW-3 (#1942): the area only for one person in a project (docs/specs/private-area.md, docs/adr/0036-private-areas.md).
 *
 * It is a project of its own that nobody sees (`spec_projects.kind` `private`, the migration `private_areas`), as the organisation's knowledge
 * project is (`../org-knowledge-project.ts`): one for each person and project, made when they first keep something there. Its pages, files,
 * folders and recordings have its id as their project's, so whatever reads "the project" leaves them out. Who may do what in it:
 * `privateAccess` in `../authz.ts`; that the database shows it to nobody else: the policy `private_area`.
 */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'
import { findLiveProject } from '../authz.ts'
import { privateAreaKey } from './keys.ts'

/** The area's name in the table; the app says "Only you". */
export const PRIVATE_AREA_NAME = 'Only you'

export interface PrivateArea {
  id: string
  /** The project it belongs to. */
  projectId: string
}

/** The person's area in the project, or null when they have none (or this transaction is not theirs). */
export async function findPrivateArea(tx: OrgTx, projectId: string, userId: string): Promise<PrivateArea | null> {
  const [row] = await tx.named('specs.private_area.find')<PrivateArea>`
    select id, private_of as "projectId" from spec_projects
    where org_id = ${tx.orgId} and private_of = ${projectId} and private_to = ${userId} and kind = 'private'`
  return row ?? null
}

/** Of these files and documents, those that are in private areas this transaction sees: what of an answer only its person can open. */
export async function privateAmong(tx: OrgTx, ids: readonly string[]): Promise<Array<{ id: string; documentId: string | null; projectId: string; areaId: string }>> {
  if (ids.length === 0 || tx.privateAreas === 'nobody') return []
  const named = textArray([...new Set(ids)])
  return tx.named('specs.private_area.files')<{ id: string; documentId: string | null; projectId: string; areaId: string }>`
    select f.id, f.document_id as "documentId", p.private_of as "projectId", p.id as "areaId" from knowledge_files f join spec_projects p on p.org_id = f.org_id and p.id = f.project_id and p.kind = 'private'
    where f.org_id = ${tx.orgId} and (f.id = any(${named}::uuid[]) or f.document_id = any(${named}::uuid[])) and f.status <> 'deleted'`
}

/** Whether what is kept at `placeId` counts in the project for this person: it is the project itself, or their own area in it. */
export async function isPlaceOf(tx: OrgTx, placeId: string, projectId: string, userId: string): Promise<boolean> {
  return placeId === projectId || (await findPrivateArea(tx, projectId, userId))?.id === placeId
}

/** The project a private area belongs to, or null when `projectId` is no area that this transaction sees. */
export async function projectOfArea(tx: OrgTx, projectId: string): Promise<string | null> {
  const [row] = await tx.named('specs.private_area.project')<{ projectId: string }>`
    select private_of as "projectId" from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and kind = 'private'`
  return row?.projectId ?? null
}

/** The person's area in the project, made when they have none; two at the same moment end with one. The caller has checked their role. */
export async function ensurePrivateArea(tx: OrgTx, at: { projectId: string; userId: string; now: Date }): Promise<PrivateArea> {
  const found = await findPrivateArea(tx, at.projectId, at.userId)
  if (found) return found
  if (!(await findLiveProject(tx, at.projectId))) throw new Error('specs.private_area: the project is not a live one')
  for (let attempt = 0; attempt < 20; attempt++) {
    // `do nothing` for either unique index: another request made the area, or an unseen project has the key
    const made = await tx.named('specs.private_area.insert')`
      insert into spec_projects (id, org_id, key, name, visibility, created_by, created_at, updated_at, kind, private_of, private_to)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${privateAreaKey()}, ${PRIVATE_AREA_NAME}, 'private', ${at.userId}, ${at.now}, ${at.now}, 'private', ${at.projectId}, ${at.userId})
      on conflict do nothing`
    const area = await findPrivateArea(tx, at.projectId, at.userId)
    if (area) return area
    if ((made.count ?? 0) > 0) throw new Error('specs.private_area: the transaction does not see the area it made')
  }
  throw new Error('specs.private_area: no free key after 20 tries')
}
