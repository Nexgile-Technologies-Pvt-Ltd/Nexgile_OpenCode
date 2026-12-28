/**
 * **Mark as do not touch** (MAP-5, docs/specs/oddities.md): what is marked, and from where. A line of code, a file of a box and a passage of a
 * design ask here; the form is one of the page's (`MarkHost.tsx`), which the frame of a project has once. Without one nobody may mark
 * here, and nothing offers it.
 */
import { useSyncExternalStore } from 'react'
import type { OpenPointCode } from '@nexgile/platform-client'

export type MarkedPlace = Partial<Pick<OpenPointCode, 'repository' | 'lineFrom' | 'lineTo'>> & Pick<OpenPointCode, 'path'>

export interface ToMark {
  /** The words of a passage: what must stay is asked with them. */
  title?: string
  places: readonly MarkedPlace[]
  /** The design whose passage it is. */
  documentId?: string
  /** Gives the focus back to where the person was, when the element that had it cannot do that itself. */
  back?(): void
}

let asked: ToMark | null = null
let host: { projectId: string } | null = null
const listeners = new Set<() => void>()
const tell = () => {
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function askToMark(next: ToMark | null): void {
  asked = next
  tell()
}
export const useToMark = (): ToMark | null => useSyncExternalStore(subscribe, () => asked, () => null)

/** The page has the form, for this project. Answers what takes it away again. */
export function offerMarking(projectId: string): () => void {
  const mine = { projectId }
  host = mine
  tell()
  return () => {
    // the next page may have offered its own by now
    if (host !== mine) return
    host = null
    asked = null
    tell()
  }
}
export const mayMarkIn = (projectId: string): boolean => host?.projectId === projectId
export const useMayMark = (): boolean => useSyncExternalStore(subscribe, () => host !== null, () => false)
