/**
 * QAL-1: a person with whom somebody shared a document hears of it, with who did it, what they can do there and the way in: whoever has a
 * role on the project anyhow opens the page itself, anybody else the page of what is shared with them. Not of another access later, nor
 * that it was taken away, nor of a share that somebody gave to themselves.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from '../notifications/producers.ts'
import { effectiveAccess, shareRoleOf, type SpecsProjectRef } from './authz.ts'
import { documentLink } from './document-link.ts'
import type { ShareView } from './shares.ts'

export async function tellShared(tx: OrgTx, notifier: SpecsNotifier, actorId: string, { documentId, userId, role, sharedAt }: ShareView): Promise<void> {
  if (userId === actorId) return
  const link = await documentLink(tx, documentId)
  const [row] = await tx.named('specs.share.notice')<Omit<SpecsProjectRef, 'orgId'> & { title: string; actorName: string | null }>`
    select p.id, p.visibility, p.kind, left(coalesce(s.title || ': ', '') || d.title, 200) as title,
      (select nullif(btrim(left(u.display_name, 200)), '') from users u where u.id = ${actorId}::uuid) as "actorName"
    from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId}`
  if (!link || !row) return
  const { title, actorName, ...project } = row
  const access = await effectiveAccess(tx, { userId }, { ...project, orgId: tx.orgId })
  await notifier.notify(tx, {
    type: 'specs.document.shared',
    orgId: tx.orgId,
    recipients: [userId],
    payload: { ...link, title, role: access.role && !access.areas ? null : shareRoleOf(access.orgRole ?? 'viewer', role), actorName },
    actorId,
    // whose share was taken away and is given again hears of it again
    dedupeKey: `specs.document.shared:${documentId}:${sharedAt.getTime()}`,
  })
}
