/**
 * QAL-1: a person who got a role on a project hears of it, with who gave it and the way in. Not of another role later, nor
 * that they lost one, nor somebody who took it themselves or came with an invitation: that led them there. The role told is
 * what they can do: at most Viewer for a Viewer of the organisation.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from '../notifications/producers.ts'
import { combineRoles } from './authz.ts'
import type { MemberView } from './reads.ts'

export async function tellAddedMember(tx: OrgTx, notifier: SpecsNotifier, actorId: string, projectId: string, member: MemberView): Promise<void> {
  const role = combineRoles(member.orgRole, member.role, 'private')
  if (member.userId === actorId || !role) return
  const [row] = await tx.named('specs.member.notice')<{ key: string; name: string; actorName: string | null }>`
    select p.key, left(p.name, 200) as name, (select nullif(btrim(left(u.display_name, 200)), '') from users u where u.id = ${actorId}::uuid) as "actorName"
    from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  if (!row) return
  await notifier.notify(tx, {
    type: 'specs.member.added',
    orgId: tx.orgId,
    recipients: [member.userId],
    payload: { projectId, projectKey: row.key, projectName: row.name, role, actorName: row.actorName },
    actorId,
    // who was taken out and is added again hears of it again
    dedupeKey: `specs.member.added:${projectId}:${member.addedAt.getTime()}`,
  })
}
