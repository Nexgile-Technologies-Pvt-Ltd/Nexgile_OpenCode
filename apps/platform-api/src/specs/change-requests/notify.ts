/**
 * SCP-3: whom a change request is told, through PLT-12's notifier in the transaction of the change:
 *
 * - `specs.change_request.waiting`: the people of a step that opened (or the outside person who decides), once it is
 *   their turn, and whoever stands in for one of them (SGN-8), with a line that says for whom;
 * - `specs.change_request.decided`: who wrote it and who sent it, once it is decided, except the person who did and the
 *   one they did it for;
 * - `specs.change_request.done_for_you`: whom a deputy stood in for (SGN-8), at each decision in their name.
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

/** Whose turn it is now: these people, and their deputies with the name of whom they stand in for. */
export interface Asked {
  people: readonly string[]
  deputies?: ReadonlyArray<{ userId: string; forName: string | null }>
}

export async function notifyTurn(tx: OrgTx, env: NotifyEnv, actorId: string, r: Request, { people, deputies = [] }: Asked, round = 0): Promise<void> {
  const { notifier } = env
  const recipients = people.filter((id) => id !== actorId)
  if (!notifier || recipients.length + deputies.length === 0) return
  const about = await base(tx, r, actorId)
  if (!about) return
  const given = r.outsideUserId ? (await guestDocuments(tx, r.outsideUserId)).find((d) => d.projectId === r.projectId && d.role === 'approver') : undefined
  const tell = (to: string[], why: { standsInFor?: string | null } = {}) =>
    notifier.notify(tx, {
      type: 'specs.change_request.waiting',
      orgId: tx.orgId,
      recipients: to,
      payload: { ...about, documentId: given?.documentId ?? null, ...why },
      actorId,
      dedupeKey: `change-request:${r.id}:waiting:${r.version}:${round}`,
    })
  if (recipients.length > 0) await tell(recipients)
  for (const d of deputies) await tell([d.userId], { standsInFor: d.forName })
}

export async function notifyDecided(tx: OrgTx, env: NotifyEnv, actorId: string, r: Request, decision: ChangeRequestOutcome, how: { signedName?: string | undefined; forUserId: string | null }): Promise<void> {
  const recipients = [...new Set([r.createdBy, r.sentBy])].filter((id): id is string => id !== null && id !== actorId && id !== how.forUserId)
  if (!env.notifier || recipients.length === 0) return
  const about = await base(tx, r, actorId)
  if (!about) return
  await env.notifier.notify(tx, {
    type: 'specs.change_request.decided',
    orgId: tx.orgId,
    recipients,
    payload: { ...about, actorName: how.signedName ?? about.actorName, decision },
    actorId,
    dedupeKey: `change-request:${r.id}:decided`,
  })
}

/** Whom the actor stood in for is not there to see it: they are told what was decided in their name. */
export async function notifyDoneFor(tx: OrgTx, env: NotifyEnv, actorId: string, r: Request, decision: ChangeRequestOutcome, forUserId: string | null, verdictId: string): Promise<void> {
  if (!env.notifier || !forUserId || forUserId === actorId) return
  const about = await base(tx, r, actorId)
  if (about) await env.notifier.notify(tx, { type: 'specs.change_request.done_for_you', orgId: tx.orgId, recipients: [forUserId], payload: { ...about, decision }, actorId, dedupeKey: `change-request:done-for:${verdictId}` })
}
