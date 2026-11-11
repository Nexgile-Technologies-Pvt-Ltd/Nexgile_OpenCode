/**
 * COW-04: the model and effort the user picks in a chat are remembered for the next new chat
 * (Settings > AI can say to always start on the defaults instead). Only a chat the user works in
 * counts: not a hidden helper session or a subtask.
 */
import type { Session } from '@nexgile/shared/protocol'
import { resolveSessionConnection } from '@nexgile/shared/agent/backend'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { rememberLastSessionChoice } from '@nexgile/shared/config/storage'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'

type ChoiceSession = Pick<Session, 'workspaceId' | 'llmConnection' | 'model' | 'thinkingLevel' | 'hidden' | 'parentSessionId'>

/** The connection the session runs on: its own, else the workspace's default, else the app's. */
function connectionOf(session: ChoiceSession): string | undefined {
  if (session.llmConnection) return session.llmConnection
  const workspace = getWorkspaceByNameOrId(session.workspaceId)
  const wsDefault = workspace ? loadWorkspaceConfig(workspace.rootPath)?.defaults?.defaultLlmConnection : undefined
  return resolveSessionConnection(undefined, wsDefault)?.slug
}

/** Remember the model (`model`), the effort (`thinkingLevel`) or the connection the user just picked. */
export function rememberSessionChoice(session: ChoiceSession | null | undefined, what: 'model' | 'thinkingLevel' | 'connection'): void {
  if (!session || session.hidden || session.parentSessionId) return
  const llmConnection = connectionOf(session)
  if (!llmConnection) return
  if (what === 'thinkingLevel') rememberLastSessionChoice({ llmConnection, thinkingLevel: session.thinkingLevel })
  else rememberLastSessionChoice({ llmConnection, model: session.model })
}
