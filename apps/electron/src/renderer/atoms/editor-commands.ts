/**
 * Editor commands (MSH-09): the composer catches `/btw`, `/context`, `/memory`, `/goal`, `/batch`,
 * `/import`, `/spec` and `/migrate-to-skills` before send and hands them to the session's chat
 * page (EditorCommandHost), which opens the `/btw` pane or a command card.
 */

import { atom } from 'jotai'
import type { EditorCommand } from '@nexgile/shared/slash-commands'

export interface EditorCommandRequestEntry {
  /** Increases with each command, so the same command typed twice runs twice */
  seq: number
  sessionId: string
  command: EditorCommand
}

/** The last editor command typed in any composer (the session's EditorCommandHost runs it) */
export const editorCommandRequestAtom = atom<EditorCommandRequestEntry | null>(null)

let nextSeq = 1

/** Hand an editor command typed in a session's composer to its chat page */
export const dispatchEditorCommandAtom = atom(null, (_get, set, update: { sessionId: string; command: EditorCommand }) => {
  set(editorCommandRequestAtom, { seq: nextSeq++, ...update })
})

/** One `/btw` exchange in the side pane */
export interface BtwExchange {
  id: string
  question: string
  answer: string
  status: 'pending' | 'done' | 'error'
  error?: string
}

/** Sessions whose `/btw` pane is open */
export const btwPaneSessionsAtom = atom<ReadonlySet<string>>(new Set<string>())

/** Open / close one session's `/btw` pane */
export const toggleBtwPaneAtom = atom(null, (get, set, update: { sessionId: string; open?: boolean }) => {
  const current = get(btwPaneSessionsAtom)
  const open = update.open ?? !current.has(update.sessionId)
  if (open === current.has(update.sessionId)) return
  const next = new Set(current)
  if (open) next.add(update.sessionId)
  else next.delete(update.sessionId)
  set(btwPaneSessionsAtom, next)
})

/** Side-question exchanges by session */
export const btwExchangesAtom = atom<Record<string, BtwExchange[]>>({})
