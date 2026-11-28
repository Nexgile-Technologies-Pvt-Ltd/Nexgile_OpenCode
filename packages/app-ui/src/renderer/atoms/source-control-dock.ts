/**
 * The Source Control pane (desktop): the title bar's branch button (or ⌘⇧G / Ctrl+Shift+G)
 * toggles the focused session's pane; ChatPage shows it beside the transcript.
 */

import { atom } from 'jotai'

/** Sessions whose Source Control pane is open */
export const sourceControlDockSessionsAtom = atom<ReadonlySet<string>>(new Set<string>())

/** Open / close one session's Source Control pane */
export const toggleSourceControlDockAtom = atom(null, (get, set, update: { sessionId: string; open?: boolean }) => {
  const current = get(sourceControlDockSessionsAtom)
  const open = update.open ?? !current.has(update.sessionId)
  if (open === current.has(update.sessionId)) return
  const next = new Set(current)
  if (open) next.add(update.sessionId)
  else next.delete(update.sessionId)
  set(sourceControlDockSessionsAtom, next)
})
