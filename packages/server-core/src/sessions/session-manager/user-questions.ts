/**
 * Questions the agent asks the user (`ask_followup_question`, `ask_questions`, as in the Coding
 * Agent): the tool call waits while the chat shows the question (`user_question_request`) in the
 * composer's place; the user's answer becomes the call's result. Stopping the turn withdraws it
 * (`cancel`). Both backends run these tools in this process, so this one path serves Claude and Pi.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import { isThreadSession } from '@nexgile/shared/agent'
import { DEFAULT_MODE_SLUG, getModeBySlug } from '@nexgile/shared/modes'
import { loadSessionModesFor } from '@nexgile/shared/modes/session-prompt'
import type { UserQuestionAnswer as WireAnswer, UserQuestionRequest } from '@nexgile/shared/protocol'
import type { UserQuestion, UserQuestionAnswer } from '@nexgile/session-tools-core'
import { sessionLog } from './runtime'
import { isAttendedSession, type ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'
import { isBackgroundSubtask } from './delegation'

/**
 * How long a question in a chat nobody watches waits before it is answered "nobody answered"
 * (Coding Agent `UNWATCHED_QUESTION_WAIT_SECONDS`): automations, task steps, hidden and unattended
 * sessions and project threads. A person who answers first decides it.
 */
export const UNWATCHED_QUESTION_WAIT_MS = 120_000

export interface PendingUserQuestion {
  sessionId: string
  /** The question as shown (for a picked suggestion's mode) */
  request: UserQuestionRequest
  resolve: (answer: UserQuestionAnswer) => void
}

/** Show the question in the session's chat; resolves with the user's answer, or `cancel` once the turn stops. */
export function askUserQuestion(this: SessionManager, managed: ManagedSession, question: UserQuestion): Promise<UserQuestionAnswer> {
  const requestId = `question-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  let request: UserQuestionRequest
  if (question.kind === 'followup') {
    const modes = loadSessionModesFor({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
    request = {
      requestId,
      sessionId: managed.id,
      kind: 'followup',
      question: question.question,
      suggestions: question.suggestions.map(s => {
        // An answer that names the mode the chat is in switches nothing: it is shown and taken without a mode
        const slug = s.mode && s.mode !== (managed.modeSlug || DEFAULT_MODE_SLUG) ? s.mode : undefined
        const mode = slug ? getModeBySlug(slug, modes) : undefined
        return { answer: s.answer, ...(slug ? { mode: slug } : {}), ...(mode ? { modeName: mode.name } : {}), ...(s.title !== undefined ? { title: s.title } : {}), ...(s.about !== undefined ? { about: s.about } : {}) }
      }),
      // Orchestrator decisions must wait for the person even if the model omits
      // approval (or sends null/false). Other modes retain their existing policy.
      // what a word means is no decision to go ahead
      ...(question.word === undefined && (question.approval === true || managed.modeSlug === 'orchestrator') ? { approval: true } : {}),
      ...(question.spec ? { spec: question.spec } : {}),
      ...(question.word !== undefined ? { word: question.word } : {}),
    }
  } else {
    request = { requestId, sessionId: managed.id, kind: 'questions', questions: question.questions }
  }
  const unwatched = !isAttendedSession(managed) || isThreadSession(managed.id) || isBackgroundSubtask(managed.id)
  return new Promise<UserQuestionAnswer>(resolve => {
    let timer: ReturnType<typeof setTimeout> | undefined
    this.pendingUserQuestions.set(requestId, {
      sessionId: managed.id,
      request,
      resolve: answer => {
        if (!this.pendingUserQuestions.delete(requestId)) return
        if (timer) clearTimeout(timer)
        this.sendEvent({ type: 'user_question_closed', sessionId: managed.id, requestId, withdrawn: answer.action === 'cancel' }, managed.workspace.id)
        resolve(answer)
      },
    })
    if (unwatched && !(request.kind === 'followup' && request.approval === true && managed.modeSlug === 'orchestrator')) {
      timer = setTimeout(() => {
        sessionLog.info(`[questions] ${requestId} unanswered in a chat nobody watches`)
        this.pendingUserQuestions.get(requestId)?.resolve({ action: 'unanswered' })
      }, this.unwatchedQuestionWaitMs ?? UNWATCHED_QUESTION_WAIT_MS)
      timer.unref?.()
    }
    sessionLog.info(`[questions] session ${managed.id} asks the user (${requestId}, ${request.kind}${question.kind === 'followup' && question.approval ? ', approval' : ''})`)
    this.sendEvent({ type: 'user_question_request', sessionId: managed.id, request }, managed.workspace.id)
  })
}

/** Deliver the user's answer. False when no such question is waiting (answered, withdrawn). `note`: what the agent reads after it. `by`: who answered, where the connection says it. */
export function respondToUserQuestion(this: SessionManager, sessionId: string, requestId: string, answer: WireAnswer, note?: string, by?: string): boolean {
  const pending = this.pendingUserQuestions.get(requestId)
  if (!pending || pending.sessionId !== sessionId) return false
  const request = pending.request
  if (answer.action === 'dismiss') {
    // Only a question set can be dismissed; a follow-up question is answered or the turn stopped
    if (request.kind !== 'questions') return false
    pending.resolve({ action: 'dismiss' })
    return true
  }
  const text = typeof answer.text === 'string' ? answer.text : undefined
  if (request.kind === 'followup') {
    if (!text?.trim()) return false
    // The mode comes from the suggestion picked, never from the answer alone
    const picked = request.suggestions.find(s => s.answer === text)
    pending.resolve({ action: 'answer', text, ...(picked?.mode ? { mode: picked.mode } : {}), ...(note ? { note } : {}), ...(by !== undefined ? { by } : {}) })
  } else if (text?.trim()) {
    pending.resolve({ action: 'answer', text, ...(note ? { note } : {}) })
  } else {
    const answers = Array.isArray(answer.answers) ? answer.answers.map(a => Array.isArray(a) ? a.filter((l): l is string => typeof l === 'string') : []) : []
    pending.resolve({ action: 'answer', answers, ...(note ? { note } : {}) })
  }
  sessionLog.info(`[questions] ${requestId} answered in session ${sessionId}`)
  return true
}

/** Withdraw the session's open questions (the user stopped the turn or the session went away). */
export function cancelPendingUserQuestions(this: SessionManager, sessionId: string): void {
  for (const [requestId, pending] of [...this.pendingUserQuestions]) {
    if (pending.sessionId !== sessionId) continue
    sessionLog.info(`[questions] ${requestId} withdrawn: the turn stopped`)
    pending.resolve({ action: 'cancel' })
  }
}
