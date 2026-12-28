/**
 * DOC-7: how a person left the Specs tab of a project, in this browser: which view shows, and which folders are closed. PGE-4: and the
 * tree beside a document, which has the same folders.
 */
import { useCallback, useState } from 'react'
import { TREE_CHOICES, type TreeChoice } from './spec-tree'

export type SpecsView = 'contents' | 'changes'

export interface ViewState {
  /** Null until the person chose one: a project with folders starts with its contents, another one with its latest changes. */
  view: SpecsView | null
  /** Null until the person opened or closed one. */
  closed: string[] | null
  tree: TreeViewState
}

export interface TreeViewState {
  /** The documents and features that the person opened or closed, the last one last. */
  toggled: [key: string, isOpen: boolean][]
  /** What they closed above a document, or that document itself, while its page was open. Another page forgets it. */
  here: { of: string; closed: string[] } | null
  /** Which documents show. */
  only: TreeChoice
}

const PREFIX = 'nexgile.specs.contents:'
const CLOSED_MAX = 400
const NOTHING_CHOSEN: ViewState = { view: null, closed: null, tree: { toggled: [], here: null, only: 'all' } }

const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string').slice(-CLOSED_MAX) : [])

function treeOf(value: unknown): TreeViewState {
  const { toggled, here, only } = (value ?? {}) as { toggled?: unknown; here?: { of?: unknown; closed?: unknown } | null; only?: unknown }
  return {
    toggled: Array.isArray(toggled) ? toggled.filter((one): one is [string, boolean] => Array.isArray(one) && typeof one[0] === 'string' && typeof one[1] === 'boolean').slice(-CLOSED_MAX) : [],
    here: typeof here?.of === 'string' ? { of: here.of, closed: stringsOf(here.closed) } : null,
    only: TREE_CHOICES.find((one) => one === only) ?? 'all',
  }
}

export function parseViewState(text: string | null): ViewState {
  try {
    const value = JSON.parse(text ?? 'null') as { view?: unknown; closed?: unknown; tree?: unknown } | null
    return {
      view: value?.view === 'contents' || value?.view === 'changes' ? value.view : null,
      closed: Array.isArray(value?.closed) ? stringsOf(value.closed) : null,
      tree: treeOf(value?.tree),
    }
  } catch {
    return NOTHING_CHOSEN
  }
}

export function useViewState(projectId: string): [ViewState, (change: Partial<ViewState>) => void] {
  const [state, setState] = useState<ViewState>(() => {
    try {
      return parseViewState(localStorage.getItem(PREFIX + projectId))
    } catch {
      return NOTHING_CHOSEN
    }
  })
  const change = useCallback((next: Partial<ViewState>) => {
    setState((prev) => {
      const now = { ...prev, ...next, ...(next.closed ? { closed: next.closed.slice(-CLOSED_MAX) } : {}), ...(next.tree ? { tree: { ...next.tree, toggled: next.tree.toggled.slice(-CLOSED_MAX) } } : {}) }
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
