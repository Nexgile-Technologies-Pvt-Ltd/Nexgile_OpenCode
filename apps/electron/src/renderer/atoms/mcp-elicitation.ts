/**
 * MCP servers' requests for input waiting in each session (MCP-07). The main
 * process sends `elicitation_request` when a server asks and
 * `elicitation_closed` when the form goes away (answered, withdrawn, or the
 * turn stopped); the session's composer shows the first one as a form.
 */

import { atom } from 'jotai'
import type { McpElicitationRequest } from '@nexgile/shared/protocol'

/** Waiting requests by session, oldest first */
export const pendingElicitationsAtom = atom<Record<string, McpElicitationRequest[]>>({})

/** A server asked for input */
export const addPendingElicitationAtom = atom(null, (get, set, request: McpElicitationRequest) => {
  const all = get(pendingElicitationsAtom)
  const list = all[request.sessionId] ?? []
  if (list.some(r => r.requestId === request.requestId)) return
  set(pendingElicitationsAtom, { ...all, [request.sessionId]: [...list, request] })
})

/** A request was answered or withdrawn */
export const removePendingElicitationAtom = atom(null, (get, set, update: { sessionId: string; requestId: string }) => {
  const all = get(pendingElicitationsAtom)
  const list = all[update.sessionId]
  if (!list?.some(r => r.requestId === update.requestId)) return
  const rest = list.filter(r => r.requestId !== update.requestId)
  const next = { ...all }
  if (rest.length) next[update.sessionId] = rest
  else delete next[update.sessionId]
  set(pendingElicitationsAtom, next)
})
