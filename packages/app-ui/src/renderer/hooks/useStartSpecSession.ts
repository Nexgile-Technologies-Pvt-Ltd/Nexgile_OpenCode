/**
 * Start a chat with the Spec agent (E5): create a session that runs as the `spec` agent in the
 * same project as the Specs panel, open it, and send the first prompt. Used by the Specs panel's
 * "+" (write a new spec's documents) and the spec page's "Review" button.
 */

import { useCallback } from 'react'
import { SPEC_AGENT_ID } from '@nexgile/shared/agents'
import { useAppShellContext } from '@/context/AppShellContext'
import { navigateFromHere, routes } from '@/lib/navigate'

export interface StartSpecSessionOptions {
  /** The first message (usually references the spec with a [spec:<name>] mention) */
  prompt: string
  /** Working directory of the project the spec belongs to (the active session's) */
  workingDirectory?: string
  /** Agent to run as: the Spec agent (default) or the Bug Fix agent for bug specs */
  agentId?: string
}

export function useStartSpecSession() {
  const { activeWorkspaceId, onCreateSession, onSendMessage } = useAppShellContext()

  return useCallback(async ({ prompt, workingDirectory, agentId }: StartSpecSessionOptions): Promise<string | null> => {
    if (!activeWorkspaceId) return null
    const goFromHere = navigateFromHere()
    const session = await onCreateSession(activeWorkspaceId, {
      agentId: agentId ?? SPEC_AGENT_ID,
      ...(workingDirectory ? { workingDirectory } : {}),
    })
    goFromHere(routes.view.allSessions(session.id))
    onSendMessage(session.id, prompt)
    return session.id
  }, [activeWorkspaceId, onCreateSession, onSendMessage])
}
