/**
 * MCP elicitation (MCP-07): an MCP server of the session asks for input in the
 * middle of a call. The session's Elicitation hooks run first; with no answer
 * from them a form is shown in the chat (`elicitation_request`), and the
 * ElicitationResult hooks may replace the user's answer before it is sent.
 *
 * Both backends call MCP tools through the session's MCP pool, so this one
 * path covers Claude and Pi sessions alike.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import {
  answerElicitation,
  elicitationAnswerFromHooks,
  type ElicitationAnswer,
  type ElicitationRequest,
} from '@nexgile/shared/mcp/elicitation'
import { loadSourceConfig } from '@nexgile/shared/sources'
import type { McpElicitationAnswer, McpElicitationRequest } from '@nexgile/shared/protocol'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

export interface PendingMcpElicitation {
  sessionId: string
  /** What the form shows: a page opened or loaded again later gets it with the session (`pendingSessionInputs`) */
  request: McpElicitationRequest
  resolve: (answer: ElicitationAnswer) => void
}

/**
 * Answer a request for input from the session's MCP server `request.server`
 * (its source slug). Never throws; `cancel` when the request is withdrawn, the
 * turn is stopped or the session goes away.
 */
export function answerMcpElicitation(
  this: SessionManager,
  managed: ManagedSession,
  request: ElicitationRequest,
  signal: AbortSignal,
): Promise<ElicitationAnswer> {
  const agent = managed.agent
  const hasHooks = agent?.hasHooksJsonEvent?.bind(agent)
  const emit = agent?.emitHookEvent?.bind(agent)
  return answerElicitation(request, {
    signal,
    runHooks: hasHooks && emit
      ? async (event, fields) => {
          if (!hasHooks(event)) return { notes: [] }
          const outcome = await emit(event, { subject: request.server, fields, signal })
          const read = elicitationAnswerFromHooks(outcome, request.mode)
          for (const note of read.notes) sessionLog.info(`[mcp] ${event} hook ${note}`)
          // The action only: the values can be anything the user or a hook typed
          if (read.answer) sessionLog.info(`[mcp] ${event}: ${read.answer.action} for "${request.server}", by ${read.by ? `"${read.by}"` : 'a hook'}`)
          return read
        }
      : undefined,
    askPerson: (asked, askSignal) => this.askMcpElicitation(managed, asked, askSignal),
    onError: message => sessionLog.warn(`[mcp] ${message}`),
  }).then(answer => {
    sessionLog.info(`[mcp] request for input from "${request.server}" in ${managed.id}: ${answer.action}`)
    return answer
  })
}

/** Show the request in the session's chat; resolves with the user's answer. */
export function askMcpElicitation(
  this: SessionManager,
  managed: ManagedSession,
  request: ElicitationRequest,
  signal: AbortSignal,
): Promise<ElicitationAnswer> {
  if (signal.aborted) return Promise.resolve({ action: 'cancel' })
  const requestId = `elicit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const serverName = loadSourceConfig(managed.workspace.rootPath, request.server)?.name ?? request.server
  return new Promise<ElicitationAnswer>(resolve => {
    const close = (answer: ElicitationAnswer, withdrawn: boolean) => {
      if (!this.pendingMcpElicitations.delete(requestId)) return
      signal.removeEventListener('abort', onAbort)
      // The form goes away; a withdrawn one says why
      this.sendEvent({ type: 'elicitation_closed', sessionId: managed.id, requestId, withdrawn }, managed.workspace.id)
      resolve(answer)
    }
    const onAbort = () => close({ action: 'cancel' }, true)
    signal.addEventListener('abort', onAbort, { once: true })
    const dto: McpElicitationRequest = {
      requestId,
      sessionId: managed.id,
      server: request.server,
      serverName,
      message: request.message,
      mode: request.mode,
      ...(request.url !== undefined ? { url: request.url } : {}),
      ...(request.requestedSchema !== undefined ? { requestedSchema: request.requestedSchema } : {}),
    }
    this.pendingMcpElicitations.set(requestId, { sessionId: managed.id, request: dto, resolve: answer => close(answer, false) })
    sessionLog.info(`[mcp] "${request.server}" asks for input in session ${managed.id} (${requestId}, ${request.mode} mode)`)
    this.sendEvent({ type: 'elicitation_request', sessionId: managed.id, request: dto }, managed.workspace.id)
  })
}

/** Deliver the user's answer. False when no such request is waiting (answered, withdrawn). */
export function respondToMcpElicitation(this: SessionManager, sessionId: string, requestId: string, answer: McpElicitationAnswer): boolean {
  const pending = this.pendingMcpElicitations.get(requestId)
  if (!pending || pending.sessionId !== sessionId) return false
  const action = answer.action === 'accept' || answer.action === 'decline' ? answer.action : 'cancel'
  pending.resolve(action === 'accept' && answer.content ? { action, content: answer.content } : { action })
  return true
}

/** Cancel the session's open requests (the user stopped the turn or the session went away). */
export function cancelPendingMcpElicitations(this: SessionManager, sessionId: string): void {
  for (const [requestId, pending] of [...this.pendingMcpElicitations]) {
    if (pending.sessionId !== sessionId) continue
    sessionLog.info(`[mcp] request for input ${requestId} cancelled: the turn stopped`)
    pending.resolve({ action: 'cancel' })
  }
}
