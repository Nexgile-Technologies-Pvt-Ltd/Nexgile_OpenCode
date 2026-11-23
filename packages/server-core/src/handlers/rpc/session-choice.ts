/**
 * COW-04: the model and effort the user picks in a chat are remembered for the next new chat
 * (Settings > AI can say to always start on the defaults instead), as Claude Code saves a pick as
 * the default for new sessions: chats already open keep their own. The effort is also kept per
 * model, and picking a model brings back the effort last picked with it. Only a chat the user
 * works in counts: not a hidden helper session or a subtask.
 */
import type { Session } from '@nexgile/shared/protocol'
import { resolveSessionConnection } from '@nexgile/shared/agent/backend'
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import { getLlmConnection, getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getLastSessionChoice, rememberLastSessionChoice } from '@nexgile/shared/config/storage'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'

type ChoiceSession = Pick<Session, 'workspaceId' | 'llmConnection' | 'model' | 'thinkingLevel' | 'hidden' | 'parentSessionId' | 'projectId'>

/** The connection the session runs on: its own, else the workspace's default, else the app's. */
function connectionOf(session: ChoiceSession): string | undefined {
  if (session.llmConnection) return session.llmConnection
  const workspace = getWorkspaceByNameOrId(session.workspaceId)
  const wsDefault = workspace ? loadWorkspaceConfig(workspace.rootPath)?.defaults?.defaultLlmConnection : undefined
  return resolveSessionConnection(undefined, wsDefault)?.slug
}

/** Remember the model (`model`), the effort (`thinkingLevel`) or the connection the user just picked. */
export function rememberSessionChoice(session: ChoiceSession | null | undefined, what: 'model' | 'thinkingLevel' | 'connection'): void {
  if (!session || session.hidden || session.parentSessionId || session.projectId) return
  const llmConnection = connectionOf(session)
  if (!llmConnection) return
  if (what === 'thinkingLevel') {
    // Kept for its model too (its own, else the connection's default), as Claude Code's modelSettings
    const effortFor = session.model ?? getLlmConnection(llmConnection)?.defaultModel
    rememberLastSessionChoice({ llmConnection, thinkingLevel: session.thinkingLevel, ...(effortFor ? { effortFor } : {}) })
  } else rememberLastSessionChoice({ llmConnection, model: session.model })
}

/** The effort last picked with `model`, if any: picking that model brings it back (Claude Code). */
export function effortRememberedFor(model: string): ThinkingLevel | undefined {
  return getLastSessionChoice()?.efforts?.[model]
}

/**
 * After the user picked a model in a chat: remember it for new chats, and, as Claude Code does,
 * give the chat the effort last picked with that model (its effort picker follows through
 * `session_thinking_level_changed`).
 */
export function rememberModelPick(
  sessions: { setSessionThinkingLevel(sessionId: string, level: ThinkingLevel): void },
  session: (ChoiceSession & Pick<Session, 'id'>) | null | undefined,
): void {
  rememberSessionChoice(session, 'model')
  if (!session || session.hidden || session.parentSessionId || session.projectId || !session.model) return
  const effort = effortRememberedFor(session.model)
  if (effort && session.thinkingLevel !== effort) sessions.setSessionThinkingLevel(session.id, effort)
}
