/**
 * What stands together on a device (EVR-1): one message for a thread that waits, one for all that is finished in an organisation,
 * one for its budgets, and one for each thing that somebody shared or named the person in. A newer one of a group stands in the
 * place of the older. Pure.
 */
import { createHash } from 'node:crypto'
import type { PushKind } from '@nexgile/platform-client'
import { notificationTypeSpec, type NotificationType } from '../catalogue.ts'

export const waitGroup = (workspaceId: string, threadId: string): string => `wait:${workspaceId}:${threadId}`
/** What was held back while it was quiet, together. */
export const QUIET_GROUP = 'quiet'

/** The kinds whose messages are counted in one: `3 threads are finished`. */
export const COUNTED: ReadonlySet<PushKind> = new Set(['finished', 'budget'])

export function groupOf(type: NotificationType, payload: Record<string, unknown>, messageId: string): string {
  const kind = notificationTypeSpec(type).push!
  if (COUNTED.has(kind)) return kind
  if (kind === 'waits' && typeof payload.workspaceId === 'string' && typeof payload.threadId === 'string') return waitGroup(payload.workspaceId, payload.threadId)
  // the thing that it is about, so that a reminder stands in the place of the request
  const about = [payload.requestId, payload.releaseId, payload.exceptionId, payload.runId, payload.automationId, payload.documentId, payload.findingId, payload.caseId, payload.projectId].find((id) => typeof id === 'string')
  return `${kind}:${typeof about === 'string' ? about : messageId}`.slice(0, 300)
}

/** What names the group on a device and at the push service (RFC 8030's `Topic`): neither can tell from it what it is about. */
export const tagOf = (userId: string, orgId: string, group: string): string => createHash('sha256').update(JSON.stringify([userId, orgId, group])).digest('base64url').slice(0, 32)
