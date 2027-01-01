/**
 * The session terminal panel (desktop): the title bar's terminal button and Ctrl+` toggle the
 * focused session's panel; ChatPage shows it under the transcript. The shell keeps running in
 * the main process while the panel is hidden.
 */

import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { hostNow } from '@nexgile/ui/host-clock'
import type { TerminalSummary } from '../../shared/types'

/** Sessions whose terminal panel is open */
export const terminalDockSessionsAtom = atom<ReadonlySet<string>>(new Set<string>())

/** Sessions whose terminal panel the agent brought up (a dev server it started): it shows without taking the keyboard */
export const quietTerminalDockAtom = atom<ReadonlySet<string>>(new Set<string>())

/** Open / close one session's terminal panel; `quiet` when the agent, not the person, opens it */
export const toggleTerminalDockAtom = atom(null, (get, set, update: { sessionId: string; open?: boolean; quiet?: boolean }) => {
  const quiet = get(quietTerminalDockAtom)
  if (!!update.quiet !== quiet.has(update.sessionId)) {
    const nextQuiet = new Set(quiet)
    if (update.quiet) nextQuiet.add(update.sessionId)
    else nextQuiet.delete(update.sessionId)
    set(quietTerminalDockAtom, nextQuiet)
  }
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

// ---------------------------------------------------------------------------
// Dev servers in named terminals (issue #30): a session's terminals are its shell (terminal id =
// the session id) and the long-running commands the agent started, each in a tab named
// "Nexgile: <command>".
// ---------------------------------------------------------------------------

/** Each session's terminals as the main process last reported them (shell first) */
export const sessionTerminalsAtom = atom<Readonly<Record<string, TerminalSummary[]>>>({})

/** The tab each session's terminal panel shows (terminal id); the shell when unset */
export const selectedTerminalAtom = atom<Readonly<Record<string, string>>>({})

export const setSessionTerminalsAtom = atom(null, (get, set, update: { sessionId: string; terminals: TerminalSummary[] }) => {
  set(sessionTerminalsAtom, { ...get(sessionTerminalsAtom), [update.sessionId]: update.terminals })
})

export const selectTerminalAtom = atom(null, (get, set, update: { sessionId: string; terminalId: string }) => {
  set(selectedTerminalAtom, { ...get(selectedTerminalAtom), [update.sessionId]: update.terminalId })
})

/**
 * The terminal a session's panel shows: the selected tab while it still exists, else the shell.
 * The shell's tab is always there (its shell starts when the tab is shown).
 */
export function resolveSelectedTerminal(sessionId: string, selected: string | undefined, terminals: readonly TerminalSummary[]): string {
  if (!selected || selected === sessionId) return sessionId
  return terminals.some(t => t.terminalId === selected) ? selected : sessionId
}

/** How recent a task must be to count as just started when the session's terminals weren't known yet */
const JUST_STARTED_MS = 15_000

/**
 * Tasks in `next` that weren't in `previous` and are running: the agent just started them, so the
 * panel opens on them. When the session's terminals weren't known yet (`previous` undefined), only
 * tasks started in the last few seconds count.
 */
export function newlyStartedTasks(previous: readonly TerminalSummary[] | undefined, next: readonly TerminalSummary[], now = hostNow()): TerminalSummary[] {
  const known = new Set((previous ?? []).map(t => t.terminalId))
  return next.filter(t => t.kind === 'task' && t.running && !known.has(t.terminalId)
    && (previous !== undefined || now - t.startedAt <= JUST_STARTED_MS))
}
