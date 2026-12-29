/** Whether a file is still the evidence that was made here (LNK-4): asked by its SHA-256, which only who has the file can say. */
import { asPlatform, type Db, type OrgTx } from '@nexgile/db'
import type { EvidenceMade } from '@nexgile/platform-client'
import { guestDocuments, guestProjects } from '../../../authz/guest.ts'

/** The file with these bytes, as the activity of these projects knows it. */
export async function madeWith(tx: OrgTx, projectIds: readonly string[], sha256: string): Promise<EvidenceMade | null> {
  if (projectIds.length === 0) return null
  const [row] = await tx.named('specs.connections.evidence_check')<{ number: string; parts: number; at: Date; by: string | null }>`
    select a.data ->> 'number' as number, (a.data ->> 'parts')::int as parts, a.at, left(u.display_name, 200) as by from spec_activity a left join users u on u.id = a.actor_user_id
    where a.org_id = ${tx.orgId} and a.project_id = any(${`{${projectIds.join(',')}}`}::uuid[]) and a.verb = 'specs.connections.evidence_made' and a.data ->> 'sha256' = ${sha256} order by a.id limit 1`
  return row ? { number: row.number, parts: row.parts, madeAt: row.at.toISOString(), madeBy: row.by } : null
}

/** The same for a guest: of the projects in which something is theirs now. It says what stands in the file, and of any other file nothing. */
export async function evidenceOfGuest(db: Pick<Db, 'withOrg' | 'withGuest'>, orgId: string, userId: string, sha256: string): Promise<EvidenceMade | null> {
  const projects = await db.withGuest(orgId, userId, async (tx) => [...(await guestDocuments(tx, userId)), ...(await guestProjects(tx, userId))].map((g) => g.projectId), { name: 'guests.evidence_projects' })
  return asPlatform(() => db.withOrg(orgId, (tx) => madeWith(tx, [...new Set(projects)], sha256), { name: 'guests.evidence_check' }))
}
