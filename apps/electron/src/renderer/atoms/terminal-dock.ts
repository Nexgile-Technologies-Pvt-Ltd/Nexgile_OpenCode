/**
 * The session terminal panel (desktop): the title bar's terminal button and Ctrl+` toggle the
 * focused session's panel; ChatPage shows it under the transcript. The shell keeps running in
 * the main process while the panel is hidden.
 */

import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'

/** Sessions whose terminal panel is open */
export const terminalDockSessionsAtom = atom<ReadonlySet<string>>(new Set<string>())

/** Open / close one session's terminal panel */
export const toggleTerminalDockAtom = atom(null, (get, set, update: { sessionId: string; open?: boolean }) => {
  const current = get(terminalDockSessionsAtom)
  const open = update.open ?? !current.has(update.sessionId)
  if (open === current.has(update.sessionId)) return
  const next = new Set(current)
  if (open) next.add(update.sessionId)
  else next.delete(update.sessionId)
  set(terminalDockSessionsAtom, next)
})

export const TERMINAL_DOCK_MIN_HEIGHT = 120
export const TERMINAL_DOCK_DEFAULT_HEIGHT = 280

/** Height of the terminal panel in px (shared by all sessions, remembered across launches) */
export const terminalDockHeightAtom = atomWithStorage<number>('nexgile-terminal-dock-height', TERMINAL_DOCK_DEFAULT_HEIGHT)
