/**
 * The agent's questions to the user waiting in each session (`ask_followup_question`,
 * `ask_questions`). The main process sends `user_question_request` when the agent asks and
 * `user_question_closed` when the question goes away (answered, or withdrawn because the turn
 * stopped); the session's composer shows the first one as a card.
 */

import { atom } from 'jotai'
import type { UserQuestionRequest } from '@nexgile/shared/protocol'

/** Waiting requests by session, oldest first */
export const pendingUserQuestionsAtom = atom<Record<string, UserQuestionRequest[]>>({})

/** The agent asked */
export const addPendingUserQuestionAtom = atom(null, (get, set, request: UserQuestionRequest) => {
  const all = get(pendingUserQuestionsAtom)
  const list = all[request.sessionId] ?? []
  if (list.some(r => r.requestId === request.requestId)) return
  set(pendingUserQuestionsAtom, { ...all, [request.sessionId]: [...list, request] })
})

/** A question was answered or withdrawn */
export const removePendingUserQuestionAtom = atom(null, (get, set, update: { sessionId: string; requestId: string }) => {
  const all = get(pendingUserQuestionsAtom)
  const list = all[update.sessionId]
  if (!list?.some(r => r.requestId === update.requestId)) return
  const rest = list.filter(r => r.requestId !== update.requestId)
  const next = { ...all }
  if (rest.length) next[update.sessionId] = rest
  else delete next[update.sessionId]
  set(pendingUserQuestionsAtom, next)
})
