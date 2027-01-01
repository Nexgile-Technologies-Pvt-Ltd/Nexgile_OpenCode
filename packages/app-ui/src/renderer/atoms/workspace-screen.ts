/** The screen of a cloud workspace for programs that are no web page (MCH-7), as the runner tells it; null without one. */
import { atom } from 'jotai'
import type { ScreenState } from '@nexgile/shared/protocol'

export const workspaceScreenAtom = atom<ScreenState | null>(null)

/** The screens of threads that work on machines of their own (MCH-2), by the chats of those threads; null where that machine has none. */
export const threadScreensAtom = atom<ReadonlyMap<string, ScreenState | null>>(new Map<string, ScreenState | null>())

/** What is known of the screen beside these chats. A state that is not of a thread's machine: they have the workspace's. */
export const keepThreadScreenAtom = atom(null, (get, set, state: ScreenState, sessionIds: readonly string[]) => {
  const before = get(threadScreensAtom)
  if (!state.threadId && !sessionIds.some(id => before.has(id))) return
  const next = new Map(before)
  for (const id of sessionIds) {
    if (state.threadId) next.set(id, state.status === 'off' ? null : state)
    else next.delete(id)
  }
  set(threadScreensAtom, next)
})
