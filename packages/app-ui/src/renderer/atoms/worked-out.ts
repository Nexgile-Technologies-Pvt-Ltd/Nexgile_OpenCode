/**
 * How an answer over several sources was worked out (ACR-3, docs/cloud/questions-over-several-sources.md): which one the panel beside a chat shows, once somebody
 * asked for it at an answer. Until then the panel shows the last one of its chat.
 */
import { atom } from 'jotai'
import { showDockViewAtom } from './browser-dock'

/** `turn` counts the presses: the same answer a second time brings the panel back to it. */
export interface WorkedOut { id: string; turn: number }

export const workedOutAtom = atom<Readonly<Record<string, WorkedOut>>>({})

export const showWorkedOutAtom = atom(null, (_get, set, { dockId, id }: { dockId: string; id: string }) => {
  set(workedOutAtom, all => ({ ...all, [dockId]: { id, turn: (all[dockId]?.turn ?? 0) + 1 } }))
  set(showDockViewAtom, { dockId, view: 'data', open: true })
})
