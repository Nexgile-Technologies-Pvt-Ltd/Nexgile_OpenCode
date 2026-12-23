/**
 * SCP-3: whom a change request is told, through PLT-12's notifier in the transaction of the change:
 *
 * - `specs.change_request.waiting`: the people of a step that opened (or the outside person who decides), once it is
 *   their turn;
 * - `specs.change_request.decided`: who wrote it and who sent it, once it is decided, except the person who did.
 *
 * Payloads carry the project's id and key, the request's id and key, who acted, and the decision; never its title or a
 * reason. An outside person is told only while they have a document of the project to approve, which the payload names.
 */
import type { OrgTx } from '@nexgile/db'
import { changeRequestKey, type ChangeRequestOutcome } from '@nexgile/platform-client'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { guestDocuments } from '../../authz/guest.ts'
import type { ChangeRequestRow } from './store.ts'

interface NotifyEnv {
  notifier?: SpecsNotifier | undefined
}

type Request = Pick<ChangeRequestRow, 'id' | 'projectId' | 'number' | 'version' | 'outsideUserId' | 'createdBy' | 'sentBy'>

async function base(tx: OrgTx, r: Request, actorId: string) {
  const [row] = await tx.named('specs.change_requests.notify')<{ key: string; actorName: string | null }>`
    select p.key, (select left(u.display_name, 200) from users u where u.id = ${actorId}::uuid) as "actorName" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${r.projectId}`
  return row ? { projectId: r.projectId, projectKey: row.key, requestId: r.id, requestKey: changeRequestKey(r.number), actorName: row.actorName } : null
}

export async function notifyTurn(tx: OrgTx, env: NotifyEnv, actorId: string, r: Request, people: readonly string[], round = 0): Promise<void> {
  const recipients = people.filter((id) => id !== actorId)
  if (!env.notifier || recipients.length === 0) return
  const about = await base(tx, r, actorId)
  if (!about) return
  const given = r.outsideUserId ? (await guestDocuments(tx, r.outsideUserId)).find((d) => d.projectId === r.projectId && d.role === 'approver') : undefined
  await env.notifier.notify(tx, {
    type: 'specs.change_request.waiting',
    orgId: tx.orgId,
    recipients,
    payload: { ...about, documentId: given?.documentId ?? null },
    actorId,
    dedupeKey: `change-request:${r.id}:waiting:${r.version}:${round}`,
  })
}

export async function notifyDecided(tx: OrgTx, env: NotifyEnv, actorId: string, r: Request, decision: ChangeRequestOutcome, signedName?: string): Promise<void> {
  const recipients = [...new Set([r.createdBy, r.sentBy])].filter((id): id is string => id !== null && id !== actorId)
  if (!env.notifier || recipients.length === 0) return
  const about = await base(tx, r, actorId)
  if (!about) return
  await env.notifier.notify(tx, {
    type: 'specs.change_request.decided',
    orgId: tx.orgId,
    recipients,
    payload: { ...about, actorName: signedName ?? about.actorName, decision },
    actorId,
    dedupeKey: `change-request:${r.id}:decided`,
  })
}
