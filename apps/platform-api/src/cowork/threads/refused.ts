/**
 * Who was refused at a door outside the app, for the administrator's record (LST-3): `cowork_thread.refused`, beside what succeeded there.
 *
 * Only what somebody may not do is written: a right, a place in the workspace, a budget, an account that nobody knows. A mistake in the
 * words of a request, a limit on how often one may ask, and a part that is switched off are answered at the door, and are no such record.
 * Routes of the API write `authz.denied` themselves for what is refused before they run (http/bind-routes.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { budgetEndOf, type CoworkThreadDoor } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditEventInput, AuditSink } from '../../audit/sink.ts'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { isApiError } from '../../http/errors.ts'
import { DOOR_CLOSED } from './closed-doors.ts'
import { isUuid } from './store.ts'

type Details = AuditDetailsOf<'cowork_thread.refused'>
export type WhyRefused = Details['reason']

/** What of an error of `startThread`, `sendMessage` or `stopThread` is a refusal of somebody. */
export function whyRefused(error: unknown): WhyRefused | null {
  if (!isApiError(error)) return null
  const details = (error.details ?? {}) as { reason?: unknown; workspaceRole?: unknown }
  if (budgetEndOf(error.details)) return 'budget'
  if (details.reason === DOOR_CLOSED) return 'door_closed'
  switch (error.code) {
    case 'forbidden': return details.workspaceRole === undefined ? 'rights' : 'workspace'
    // what somebody may not see is answered as if it were not there
    case 'not_found': return 'workspace'
    case 'conflict': return details.reason === 'access_lost' ? 'workspace' : null
    default: return null
  }
}

/** Whoever left, or whose roles lack the right, has no place in the workspace either: the first of these is what an administrator looks for. */
export async function whatIsMissing(tx: OrgTx, userId: string, why: WhyRefused): Promise<WhyRefused> {
  if (why === 'budget' || why === 'door_closed') return why
  const who = await memberNow(tx, userId)
  return !who ? 'not_member' : memberAllows(who, 'cowork.threads.start') ? why : 'rights'
}

export interface RefusedAtDoor {
  door: CoworkThreadDoor
  asked: Details['asked']
  reason: WhyRefused
  actor: AuditEventInput['actor']
  /** As the caller named them: an id that is none is left out. */
  threadId?: string | undefined
  workspaceId?: string | undefined
  repositoryId?: string | undefined
  isService?: boolean | undefined
  inTheNameOf?: string | undefined
  request?: { requestId?: string | null; ip?: string | null; userAgent?: string | null } | undefined
}

const idIn = <K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> => (value !== undefined && isUuid(value) ? ({ [key]: value.toLowerCase() } as Record<K, string>) : {})

export function recordRefused(audit: AuditSink, tx: OrgTx, what: RefusedAtDoor): Promise<void> {
  const { threadId, request } = what
  return audit.record(
    {
      action: 'cowork_thread.refused',
      orgId: tx.orgId,
      actor: what.actor,
      ...(threadId !== undefined && isUuid(threadId) ? { target: { type: 'cowork_thread', id: threadId.toLowerCase() } } : {}),
      outcome: 'denied',
      details: {
        door: what.door, asked: what.asked, reason: what.reason,
        ...idIn('workspaceId', what.workspaceId), ...idIn('repositoryId', what.repositoryId), ...idIn('inTheNameOf', what.inTheNameOf),
        ...(what.isService ? { service: true as const } : {}),
      },
      requestId: request?.requestId ?? null,
      ip: request?.ip ?? null,
      userAgent: request?.userAgent ?? null,
    },
    tx,
  )
}
