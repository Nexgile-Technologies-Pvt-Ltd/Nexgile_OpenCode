/**
 * The callers of `notify()` that this issue adds to modules already on `main` (PLT-12 step 13), each in the
 * transaction of its event:
 *
 * - `notificationRunnerSink`: PLT-15's runner events `thread.failed`, `thread.finished`, `thread.turn_finished` and
 *   `thread.coordinator_posted` → everyone with `workspace.connect` on the workspace, and `thread.needs_you` and
 *   `thread.reminder` → those of them who may answer the agent, its owner and editors (dedupe key
 *   `runner-event:<event id>`, so a runner that sends an event twice notifies once);
 * - `notifyWorkspaceTransferred`: an admin gave a workspace whose owner left to a member → its new owner.
 * - `notifyWorkspaceFailed`: PLT-07's transition to `failed` → the workspace's owner and the organisation's owners and
 *   admins;
 * - `notifyInvitation`: PLT-04's invitation and its resend → an email to the invited address;
 * - `notifySetupHandover`: a step of the setup handed over → an email to the colleague's address;
 * - `notifySetupStepEnding` and `notifyHandoverEnding`: its last days → the colleague's address, and whoever handed it over;
 * - `notifyHandoverFinished`: the colleague is done → whoever handed it over;
 * - `notifyMemberJoined`: PLT-04's accepted invitation → the organisation's owners and admins (batched);
 * - `notifyJoinRequested` and `notifyJoinAccepted`: somebody asks to be let in, and was (modules/join-requests/);
 * - `notifyRoleRequested` and `notifyRoleGiven`: a viewer asks for the role Editor, and has it (modules/role-requests/);
 * - `notifyOrgDeletionScheduled`: OPS-07's organisation deletion → an email to every owner with the restore deadline;
 * - `SpecsNotifier`: what SPC-04, SPC-05, SPC-07 and SPC-10 call for their `specs.*` types (added with their rows).
 */
import type { OrgTx } from '@nexgile/db'
import type { SetupHandoverStepName, WorkspaceFailureReason } from '@nexgile/platform-client'
import type { RunnerEventSink } from '../modules/runners/event-sinks.ts'
import { workspaceWriters } from '../modules/runners/access.ts'
import type { WorkspaceRow } from '../modules/runners/store.ts'
import type { NotificationPayload, NotificationType } from './catalogue.ts'
import type { Notifier, NotifyInput, NotifyResult } from './notify.ts'

/** The runner event types that notify, by type of this catalogue (the same names). */
export const NOTIFICATION_RUNNER_EVENT_TYPES = ['thread.needs_you', 'thread.failed', 'thread.finished', 'thread.turn_finished', 'thread.coordinator_posted', 'thread.reminder'] as const

/** Of those, the ones that say that the agent waits for an answer: not for a viewer, who cannot give one. */
const WAITS_FOR_AN_ANSWER: ReadonlySet<string> = new Set(['thread.needs_you', 'thread.reminder'])

export function notificationRunnerSink(notifier: Notifier): RunnerEventSink {
  return async (event, ctx) => {
    const type = event.type as (typeof NOTIFICATION_RUNNER_EVENT_TYPES)[number]
    if (!(NOTIFICATION_RUNNER_EVENT_TYPES as readonly string[]).includes(type)) return
    await notifier.notify(ctx.tx, {
      type,
      orgId: ctx.orgId,
      // "The agent is waiting for your answer" is for people who can give one: a viewer is shown the thread, no buttons.
      recipients: WAITS_FOR_AN_ANSWER.has(type) ? await workspaceWriters(ctx.tx, ctx.workspaceId) : { resource: { type: 'workspace', id: ctx.workspaceId, orgId: ctx.orgId } },
      payload: { workspaceId: ctx.workspaceId, projectSlug: event.projectSlug ?? null, threadId: event.threadId ?? null, title: event.title ? event.title.slice(0, 200) : null },
      actorId: event.userId ?? null,
      dedupeKey: `runner-event:${event.id}`,
    })
  }
}

/** Owners and admins of the transaction's organisation. */
async function admins(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('notifications.admins')<{ user_id: string }>`select user_id from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin')`
  return rows.map((r) => r.user_id)
}

export async function notifyWorkspaceFailed(notifier: Notifier, tx: OrgTx, ws: WorkspaceRow, reason: WorkspaceFailureReason, at: Date): Promise<NotifyResult> {
  return notifier.notify(tx, {
    type: 'workspace.failed',
    orgId: tx.orgId,
    recipients: [ws.ownerUserId, ...(await admins(tx))],
    payload: { workspaceId: ws.id, workspaceName: ws.name.slice(0, 200), reason },
    dedupeKey: `workspace.failed:${ws.id}:${at.toISOString()}`,
  })
}

/** Tells the new owner of a workspace that an admin gave it to them; nothing when the admin took it. */
export async function notifyWorkspaceTransferred(notifier: Notifier, tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'name'>, move: { toUserId: string; byUserId: string; at: Date }): Promise<void> {
  if (move.toUserId === move.byUserId) return
  const [by] = await tx.named('notifications.transferred_by')<{ display_name: string | null }>`select display_name from users where id = ${move.byUserId}`
  await notifier.notify(tx, {
    type: 'workspace.transferred',
    orgId: tx.orgId,
    recipients: [move.toUserId],
    payload: { workspaceId: ws.id, workspaceName: ws.name.slice(0, 200), byName: (by?.display_name ?? '').slice(0, 200) },
    dedupeKey: `workspace.transferred:${ws.id}:${move.at.toISOString()}`,
  })
}

export async function notifyInvitation(
  notifier: Notifier,
  tx: OrgTx,
  inv: { invitationId: string; email: string; role: 'admin' | 'editor' | 'viewer'; acceptUrl: string; expiresAt: Date; invitedBy: string; sendKey: string },
): Promise<NotifyResult> {
  const [org] = await tx.named('notifications.org_name')<{ name: string }>`select name from organizations where id = ${tx.orgId}`
  const [inviter] = await tx.named('notifications.inviter_name')<{ display_name: string | null }>`select display_name from users where id = ${inv.invitedBy}`
  return notifier.notify(tx, {
    type: 'invitation.received',
    orgId: tx.orgId,
    recipients: { email: inv.email },
    payload: {
      invitationId: inv.invitationId,
      orgName: (org?.name ?? '').slice(0, 200),
      inviterName: inviter?.display_name ? inviter.display_name.slice(0, 200) : null,
      role: inv.role,
      acceptUrl: inv.acceptUrl,
      expiresAt: inv.expiresAt.toISOString(),
    },
    actorId: inv.invitedBy,
    // One email per invitation and token: a resend makes a new token, and sends again.
    dedupeKey: `invitation:${inv.invitationId}:${inv.sendKey}`,
  })
}

/** The email with the link to one step of the setup (docs/cloud/setup.md). */
export async function notifySetupHandover(
  notifier: Notifier,
  tx: OrgTx,
  h: { handoverId: string; step: SetupHandoverStepName; email: string; url: string; expiresAt: Date; handedBy: string; sendKey: string },
): Promise<NotifyResult> {
  const [org] = await tx.named('notifications.org_name')<{ name: string }>`select name from organizations where id = ${tx.orgId}`
  const [asker] = await tx.named('notifications.inviter_name')<{ display_name: string | null }>`select display_name from users where id = ${h.handedBy}`
  return notifier.notify(tx, {
    type: 'setup.step_received',
    orgId: tx.orgId,
    recipients: { email: h.email },
    payload: { handoverId: h.handoverId, orgName: (org?.name ?? '').slice(0, 200), askedBy: asker?.display_name ? asker.display_name.slice(0, 200) : null, step: h.step, url: h.url, expiresAt: h.expiresAt.toISOString() },
    actorId: h.handedBy,
    dedupeKey: `setup.handover:${h.handoverId}:${h.sendKey}`,
  })
}

/** Two days are left of a step: an email to the address it was sent to, whose person may be no member and may have no account. */
export async function notifySetupStepEnding(notifier: Notifier, tx: OrgTx, h: { id: string; step: SetupHandoverStepName; email: string; sentOn: Date; expiresAt: Date; acceptedBy: string | null }): Promise<NotifyResult> {
  const [org] = await tx.named('notifications.org_name')<{ name: string }>`select name from organizations where id = ${tx.orgId}`
  return notifier.notify(tx, {
    type: 'setup.step_ending',
    orgId: tx.orgId,
    recipients: { email: h.email },
    payload: { handoverId: h.id, orgName: (org?.name ?? '').slice(0, 200), step: h.step, opened: h.acceptedBy !== null, sentOn: h.sentOn.toISOString(), expiresAt: h.expiresAt.toISOString() },
    dedupeKey: `setup.step_ending:${h.id}:${h.expiresAt.getTime()}`,
  })
}

const nameOf = async (tx: OrgTx, userId: string | null): Promise<string | null> => {
  if (userId === null) return null
  const [person] = await tx.named('notifications.colleague_name')<{ name: string | null }>`select left(nullif(btrim(display_name), ''), 200) as name from users where id = ${userId} and deleted_at is null`
  return person?.name ?? null
}

export async function notifyHandoverEnding(notifier: Notifier, tx: OrgTx, h: { id: string; step: SetupHandoverStepName; expiresAt: Date; acceptedBy: string | null; recipients: string[] }): Promise<NotifyResult> {
  return notifier.notify(tx, {
    type: 'setup.handover_ending',
    orgId: tx.orgId,
    recipients: h.recipients,
    payload: { handoverId: h.id, step: h.step, personName: await nameOf(tx, h.acceptedBy), opened: h.acceptedBy !== null, expiresAt: h.expiresAt.toISOString() },
    dedupeKey: `setup.handover_ending:${h.id}:${h.expiresAt.getTime()}`,
  })
}

export async function notifyHandoverFinished(notifier: Notifier, tx: OrgTx, h: { handoverId: string; step: SetupHandoverStepName; hasNote: boolean; doneBy: string; at: Date; recipients: string[] }): Promise<NotifyResult> {
  return notifier.notify(tx, {
    type: 'setup.handover_finished',
    orgId: tx.orgId,
    recipients: h.recipients,
    payload: { handoverId: h.handoverId, step: h.step, personName: await nameOf(tx, h.doneBy), hasNote: h.hasNote },
    actorId: h.doneBy,
    // after 7 more days it can be finished again
    dedupeKey: `setup.handover_finished:${h.handoverId}:${h.at.getTime()}`,
  })
}

export async function notifyMemberJoined(notifier: Notifier, tx: OrgTx, m: { userId: string; role: 'admin' | 'editor' | 'viewer'; invitationId: string }): Promise<NotifyResult> {
  const [me] = await tx.named('notifications.member_name')<{ display_name: string | null }>`select display_name from users where id = ${m.userId}`
  return notifier.notify(tx, {
    type: 'member.joined',
    orgId: tx.orgId,
    recipients: await admins(tx),
    payload: { memberId: m.userId, memberName: me?.display_name ? me.display_name.slice(0, 200) : null, role: m.role },
    actorId: m.userId,
    dedupeKey: `member.joined:${m.invitationId}`,
  })
}

/** Somebody asks to be let in: the owners and admins, who decide on the Members page. */
export async function notifyJoinRequested(notifier: Notifier, tx: OrgTx, r: { requestId: string; userId: string; name: string | null; domain: string }): Promise<NotifyResult> {
  return notifier.notify(tx, {
    type: 'join_request.made',
    orgId: tx.orgId,
    recipients: await admins(tx),
    payload: { requestId: r.requestId, personName: r.name, domain: r.domain.slice(0, 200) },
    actorId: r.userId,
    dedupeKey: `join_request.made:${r.requestId}`,
  })
}

/** An administrator let them in: the new member. */
export async function notifyJoinAccepted(notifier: Notifier, tx: OrgTx, r: { requestId: string; userId: string; role: 'admin' | 'editor' | 'viewer'; acceptedBy: string }): Promise<NotifyResult> {
  return notifier.notify(tx, {
    type: 'join_request.accepted',
    orgId: tx.orgId,
    recipients: [r.userId],
    payload: { requestId: r.requestId, role: r.role },
    actorId: r.acceptedBy,
    dedupeKey: `join_request.accepted:${r.requestId}`,
  })
}

/** A viewer asks for the role Editor: the owners and admins, who decide on the Members page. */
export async function notifyRoleRequested(notifier: Notifier, tx: OrgTx, r: { requestId: string; userId: string }): Promise<NotifyResult> {
  const [me] = await tx.named('notifications.member_name')<{ display_name: string | null }>`select display_name from users where id = ${r.userId}`
  return notifier.notify(tx, {
    type: 'role_request.made',
    orgId: tx.orgId,
    recipients: await admins(tx),
    payload: { requestId: r.requestId, personName: me?.display_name?.trim().slice(0, 200) || null },
    actorId: r.userId,
    dedupeKey: `role_request.made:${r.requestId}`,
  })
}

/** An administrator gave it to them. */
export async function notifyRoleGiven(notifier: Notifier, tx: OrgTx, r: { requestId: string; userId: string; role: 'editor'; acceptedBy: string }): Promise<NotifyResult> {
  return notifier.notify(tx, {
    type: 'role_request.accepted',
    orgId: tx.orgId,
    recipients: [r.userId],
    payload: { requestId: r.requestId, role: r.role },
    actorId: r.acceptedBy,
    dedupeKey: `role_request.accepted:${r.requestId}`,
  })
}

/**
 * OPS-07: an organisation was deleted; every owner gets the email with the date it can still be restored until, the
 * owner who deleted it too (no `actorId`, which `notify()` would leave out).
 */
export async function notifyOrgDeletionScheduled(notifier: Notifier, tx: OrgTx, d: { requestId: string; hardDeleteAfter: Date }): Promise<NotifyResult> {
  const owners = await tx.named('notifications.owners')<{ user_id: string }>`select user_id from memberships where org_id = ${tx.orgId} and role = 'owner' order by user_id`
  return notifier.notify(tx, {
    type: 'org.deletion_scheduled',
    orgId: tx.orgId,
    recipients: owners.map((o) => o.user_id),
    payload: { orgId: tx.orgId, hardDeleteAfter: d.hardDeleteAfter.toISOString() },
    dedupeKey: `org.deletion_scheduled:${d.requestId}`,
  })
}

/** The `specs.*` types, once SPC-04, SPC-05, SPC-07 and SPC-10 add them to the catalogue. */
export type SpecsNotificationType = Extract<NotificationType, `specs.${string}`>

/**
 * What the specs products call (SPC-05 and SPC-07 emit their events through it): `notify()` for `specs.*` types
 * only, so a specs module cannot send another product's notifications.
 */
export interface SpecsNotifier {
  notify<T extends SpecsNotificationType>(tx: OrgTx, input: NotifyInput<T> & { payload: NotificationPayload<T> }): Promise<NotifyResult>
}

export function createSpecsNotifier(notifier: Notifier): SpecsNotifier {
  return {
    notify(tx, input) {
      if (!String(input.type).startsWith('specs.')) throw new TypeError(`SpecsNotifier: ${String(input.type)} is not a specs type`)
      return notifier.notify(tx, input as NotifyInput<NotificationType>)
    },
  }
}
