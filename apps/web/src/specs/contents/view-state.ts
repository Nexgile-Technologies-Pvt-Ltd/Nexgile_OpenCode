/** DOC-7: how a person left the Specs tab of a project, in this browser: which view shows, and which folders are closed. */
import { useCallback, useState } from 'react'

export type SpecsView = 'contents' | 'changes'

export interface ViewState {
  /** Null until the person chose one: a project with folders starts with its contents, another one with its latest changes. */
  view: SpecsView | null
  /** Null until the person opened or closed one. */
  closed: string[] | null
}

const PREFIX = 'nexgile.specs.contents:'
const CLOSED_MAX = 400

export function parseViewState(text: string | null): ViewState {
  try {
    const value = JSON.parse(text ?? 'null') as { view?: unknown; closed?: unknown } | null
    return {
      view: value?.view === 'contents' || value?.view === 'changes' ? value.view : null,
      closed: Array.isArray(value?.closed) ? value.closed.filter((id): id is string => typeof id === 'string').slice(0, CLOSED_MAX) : null,
    }
  } catch {
    return { view: null, closed: null }
  }
}

export function useViewState(projectId: string): [ViewState, (change: Partial<ViewState>) => void] {
  const [state, setState] = useState<ViewState>(() => {
    try {
      return parseViewState(localStorage.getItem(PREFIX + projectId))
    } catch {
      return { view: null, closed: null }
    }
  })
  const change = useCallback((next: Partial<ViewState>) => {
    setState((prev) => {
      const now = { ...prev, ...next, ...(next.closed ? { closed: next.closed.slice(-CLOSED_MAX) } : {}) }
      try {
        localStorage.setItem(PREFIX + projectId, JSON.stringify(now))
      } catch {
        // a browser that keeps nothing: it holds for this visit
      }
      return now
    })
  }, [projectId])
  return [state, change]
}

/** With many rows only the first level is open to begin with. */
export const ROWS_OPEN_AT_START = 80

export function closedAtStart(folders: readonly { id: string }[], rows: number): string[] {
  return rows > ROWS_OPEN_AT_START ? folders.map((f) => f.id) : []
}
