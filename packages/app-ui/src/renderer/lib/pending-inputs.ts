import type { McpElicitationRequest, PermissionRequest, Session, SessionEvent, UserQuestionRequest } from '@nexgile/shared/protocol'

export interface PendingInputs {
  permissions: Map<string, PermissionRequest[]>
  questions: Record<string, UserQuestionRequest[]>
  /** Forms of MCP servers (MCP-07) */
  elicitations: Record<string, McpElicitationRequest[]>
}

export const emptyPendingInputs = (): PendingInputs => ({ permissions: new Map(), questions: {}, elicitations: {} })

export function inputsFromSessions(sessions: Pick<Session, 'id' | 'pendingPermissions' | 'pendingUserQuestions' | 'pendingElicitations'>[]): PendingInputs {
  const state = emptyPendingInputs()
  for (const session of sessions) {
    if (session.pendingPermissions?.length) state.permissions.set(session.id, session.pendingPermissions)
    if (session.pendingUserQuestions?.length) state.questions[session.id] = session.pendingUserQuestions
    if (session.pendingElicitations?.length) state.elicitations[session.id] = session.pendingElicitations
  }
  return state
}

type Waiting<T> = Record<string, T[]>

function withAsk<T extends { requestId: string }>(all: Waiting<T>, id: string, request: T): Waiting<T> {
  const before = all[id] ?? []
  return before.some(p => p.requestId === request.requestId) ? all : { ...all, [id]: [...before, request] }
}

function withoutAsk<T extends { requestId: string }>(all: Waiting<T>, id: string, requestId: string): Waiting<T> {
  if (!all[id]?.some(p => p.requestId === requestId)) return all
  const { [id]: before, ...rest } = all
  const after = before!.filter(p => p.requestId !== requestId)
  return after.length ? { ...rest, [id]: after } : rest
}

/** Both an RPC acknowledgement and a broadcast can close the same request. Always remove by ID. */
export function applyPendingInputEvent(state: PendingInputs, event: SessionEvent): PendingInputs {
  if (!('sessionId' in event)) return state
  const id = event.sessionId
  if (event.type === 'permission_request' || event.type === 'permission_answered') {
    const before = state.permissions.get(id) ?? []
    if (event.type === 'permission_request' && before.some(p => p.requestId === event.request.requestId)) return state
    if (event.type === 'permission_answered' && !before.some(p => p.requestId === event.requestId)) return state
    const after = event.type === 'permission_request'
      ? [...before.filter(p => p.requestId !== event.request.requestId), event.request]
      : before.filter(p => p.requestId !== event.requestId)
    const permissions = new Map(state.permissions)
    if (after.length) permissions.set(id, after)
    else permissions.delete(id)
    return { ...state, permissions }
  }
  if (event.type === 'user_question_request') return { ...state, questions: withAsk(state.questions, id, event.request) }
  if (event.type === 'user_question_closed') return { ...state, questions: withoutAsk(state.questions, id, event.requestId) }
  if (event.type === 'elicitation_request') return { ...state, elicitations: withAsk(state.elicitations, id, event.request) }
  if (event.type === 'elicitation_closed') return { ...state, elicitations: withoutAsk(state.elicitations, id, event.requestId) }
  if (event.type === 'complete' || event.type === 'interrupted' || event.type === 'session_deleted') {
    const permissions = new Map(state.permissions)
    permissions.delete(id)
    const { [id]: _questions, ...questions } = state.questions
    const { [id]: _elicitations, ...elicitations } = state.elicitations
    return { permissions, questions, elicitations }
  }
  return state
}

/** What a chat waits for: the person's approval, or an answer (a question, a server's form, a sign-in). */
export type WaitingFor = 'approval' | 'input'

/** The words for what a chat waits for. A viewer of a shared workspace cannot answer (`mayAnswer`), so it is not "your" approval. */
export function waitingKey(waiting: WaitingFor, mayAnswer: boolean): string {
  return `turnCard.waiting.${waiting}${mayAnswer ? '' : 'ByOthers'}`
}

/** Everything that can stand in a chat's message box until the person answers. */
export interface WaitingAsks {
  permissions: ReadonlyMap<string, readonly unknown[]>
  credentials: ReadonlyMap<string, readonly unknown[]>
  questions: Readonly<Record<string, readonly unknown[]>>
  elicitations: Readonly<Record<string, readonly unknown[]>>
}

export function waitingFor(sessionId: string, asks: WaitingAsks): WaitingFor | null {
  if (asks.permissions.get(sessionId)?.length) return 'approval'
  if (asks.credentials.get(sessionId)?.length || asks.questions[sessionId]?.length || asks.elicitations[sessionId]?.length) return 'input'
  return null
}
