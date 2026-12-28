/**
 * RVW-6: who reads a comment without a role on its project: people whom the document is shared with (EDT-7), who have a part of the project
 * only (SGN-7), and guests (SGN-2). They may not open everything that the agent reads for the person who asked, so an answer in the comment
 * names nothing that one of them may not open.
 */
import type { OrgTx } from '@nexgile/db'
import { guestsReach } from '../../authz/guest.ts'
import { effectiveRole, findLiveDocumentProject } from '../authz.ts'
import { placesOf, type StoredPlace } from '../comment-kinds.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'

export interface PartReaders {
  /** People of the organisation. */
  people: string[]
  /** Guests may open the document, or were invited to it. */
  guests: boolean
}

export async function partReaders(tx: OrgTx, projectId: string, documentId: string): Promise<PartReaders> {
  const rows = await tx.named('specs.comment_checks.part_readers')<{ userId: string }>`
    select distinct r.user_id as "userId" from (
      select s.user_id from spec_document_shares s where s.org_id = ${tx.orgId} and s.document_id = ${documentId}
      union select a.user_id from spec_project_area_members a cross join lateral area_documents_of(a.user_id) d where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and d.document_id = ${documentId}
    ) r join memberships m on m.org_id = ${tx.orgId} and m.user_id = r.user_id order by 1`
  const project = await findLiveDocumentProject(tx, projectId)
  const people: string[] = []
  // whoever has a role on the project as well opens what everybody there does
  for (const { userId } of rows) if (!project || !(await effectiveRole(tx, { userId }, project))) people.push(userId)
  return { people, guests: await guestsReach(tx, projectId, documentId) }
}

/** Whether anybody reads the comment who may not open the rest of the project. */
export const isReadByOthers = (readers: PartReaders, thread: { membersOnly: boolean }): boolean => readers.people.length > 0 || (readers.guests && !thread.membersOnly)

/** Whether everybody who reads the comment may open these places. The person who asked could. */
export async function mayAllOpen(tx: OrgTx, readers: PartReaders, thread: { projectId: string; documentId: string; membersOnly: boolean }, places: readonly StoredPlace[]): Promise<boolean> {
  const elsewhere = places.filter((place) => place.type !== 'document' || place.documentId !== thread.documentId)
  if (elsewhere.length === 0) return true
  // what a guest may open is given to them one by one, and somebody who was invited may come later
  if (readers.guests && !thread.membersOnly) return false
  const files = elsewhere.flatMap((place) => (place.type === 'file' ? [place.fileId] : []))
  if (files.length > 0 && (await restrictedAmong(tx, thread.projectId, await peopleOf(tx, thread.projectId), files)).length > 0) return false
  const rows = elsewhere.map((other, i) => ({ id: String(i), projectId: thread.projectId, documentId: thread.documentId, other }))
  for (const userId of readers.people) {
    const seen = await placesOf(tx, userId, rows)
    if (rows.some((row) => seen.get(row.id)?.readable !== true)) return false
  }
  return true
}
