import type { PermissionRequest, Session, SessionEvent, UserQuestionRequest } from '@nexgile/shared/protocol'

export interface PendingInputs {
  permissions: Map<string, PermissionRequest[]>
  questions: Record<string, UserQuestionRequest[]>
}

export const emptyPendingInputs = (): PendingInputs => ({ permissions: new Map(), questions: {} })

export function inputsFromSessions(sessions: Pick<Session, 'id' | 'pendingPermissions' | 'pendingUserQuestions'>[]): PendingInputs {
  const state = emptyPendingInputs()
  for (const session of sessions) {
    if (session.pendingPermissions?.length) state.permissions.set(session.id, session.pendingPermissions)
    if (session.pendingUserQuestions?.length) state.questions[session.id] = session.pendingUserQuestions
  }
  return state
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
  if (event.type === 'user_question_request' || event.type === 'user_question_closed') {
    const before = state.questions[id] ?? []
    if (event.type === 'user_question_request' && before.some(p => p.requestId === event.request.requestId)) return state
    if (event.type === 'user_question_closed' && !before.some(p => p.requestId === event.requestId)) return state
    const after = event.type === 'user_question_request'
      ? [...before.filter(p => p.requestId !== event.request.requestId), event.request]
      : before.filter(p => p.requestId !== event.requestId)
    const questions = { ...state.questions }
    if (after.length) questions[id] = after
    else delete questions[id]
    return { ...state, questions }
  }
  if (event.type === 'complete' || event.type === 'interrupted' || event.type === 'session_deleted') {
    const permissions = new Map(state.permissions)
    permissions.delete(id)
    const questions = { ...state.questions }
    delete questions[id]
    return { permissions, questions }
  }
  return state
}
