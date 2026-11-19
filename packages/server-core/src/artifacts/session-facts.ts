/**
 * What the server knows about a session, for artifact provenance (ART-08).
 * Read at call time: a chat that becomes a thread, or a thread let go of,
 * records where it is when it writes.
 */

import { getThreadReportCallbacks } from '@nexgile/shared/agent'
import { COORDINATOR_MODE_SLUG } from '@nexgile/shared/modes'
import type { ArtifactSessionFacts } from './provenance'

/** The parts of a ManagedSession the facts are read from. */
export interface ArtifactSessionLike {
  id: string
  projectId?: string
  modeSlug?: string
  messages?: ReadonlyArray<{ id: string; role: string }>
  triggeredBy?: { automationId?: string; event?: string }
}

/** The turn's id: the latest user message, which started the turn the agent is in. */
export function currentTurnId(session: Pick<ArtifactSessionLike, 'messages'>): string | undefined {
  const messages = session.messages ?? []
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index]!.role === 'user') return messages[index]!.id
  }
  return undefined
}

export function artifactSessionFacts(session: ArtifactSessionLike): ArtifactSessionFacts {
  const thread = getThreadReportCallbacks(session.id)?.place
  const coordinator = session.modeSlug === COORDINATOR_MODE_SLUG && session.projectId ? session.projectId : undefined
  const turnId = currentTurnId(session)
  return {
    sessionId: session.id,
    ...(turnId ? { turnId } : {}),
    ...(session.projectId ? { projectId: session.projectId } : {}),
    ...(session.modeSlug ? { modeSlug: session.modeSlug } : {}),
    ...(thread ? { thread } : {}),
    ...(coordinator ? { coordinatorOf: coordinator } : {}),
    ...(session.triggeredBy ? { triggeredBy: { automationId: session.triggeredBy.automationId, event: session.triggeredBy.event } } : {}),
  }
}
