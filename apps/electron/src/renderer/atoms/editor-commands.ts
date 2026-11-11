/**
 * Editor commands (MSH-09): the composer catches `/btw`, `/context`, `/memory`, `/goal`, `/batch`,
 * `/import`, `/spec` and `/migrate-to-skills` before send and hands them to the session's chat
 * page (EditorCommandHost), which opens the `/btw` pane or a command card.
 */

import { atom } from 'jotai'
import type { EditorCommand } from '@nexgile/shared/slash-commands'
import type { BtwExchange } from '@nexgile/shared/protocol'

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

export type { BtwExchange }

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

/** Side-question exchanges by session (the side thread shown in its pane) */
export const btwExchangesAtom = atom<Record<string, BtwExchange[]>>({})

/** Add or replace one exchange of a session's side thread (a streamed `btw_update`, or an answer) */
export const upsertBtwExchangeAtom = atom(null, (get, set, update: { sessionId: string; exchange: BtwExchange }) => {
  const all = get(btwExchangesAtom)
  const list = all[update.sessionId] ?? []
  const index = list.findIndex(e => e.id === update.exchange.id)
  // A late stream update never takes a finished answer back to pending
  if (index >= 0 && list[index]!.status !== 'pending' && update.exchange.status === 'pending') return
  const next = index >= 0 ? list.map((e, i) => (i === index ? update.exchange : e)) : [...list, update.exchange]
  set(btwExchangesAtom, { ...all, [update.sessionId]: next })
})

/** Replace a session's side thread with the saved one, keeping questions still being answered */
export const loadBtwHistoryAtom = atom(null, (get, set, update: { sessionId: string; exchanges: BtwExchange[] }) => {
  const all = get(btwExchangesAtom)
  const saved = new Set(update.exchanges.map(e => e.id))
  const pending = (all[update.sessionId] ?? []).filter(e => e.status === 'pending' && !saved.has(e.id))
  set(btwExchangesAtom, { ...all, [update.sessionId]: [...update.exchanges, ...pending] })
})

/** The pane's width in pixels (it can be resized) */
export const BTW_PANE_MIN_WIDTH = 280
export const BTW_PANE_MAX_WIDTH = 720
export const BTW_PANE_DEFAULT_WIDTH = 360
