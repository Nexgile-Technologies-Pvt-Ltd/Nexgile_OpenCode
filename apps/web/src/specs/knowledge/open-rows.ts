/**
 * KNW-1: which rows of the tree of Knowledge are open, kept in the browser for each project. The groups are open at the start, and in
 * a small project its folders too; everything else is closed. What is above the open file or folder is open until the person closes it, and stays open when they go on to
 * another one: no row moves away under the pointer.
 */
import { useCallback, useEffect, useState } from 'react'
import type { KnowledgeFolder } from '@nexgile/platform-client'
import { ROWS_OPEN_AT_START } from '../contents/view-state'
import { folderKey, isFileKey, OURS, type OpenRow, type TreeOf } from './tree-model'

const PREFIX = 'nexgile.specs.knowledge:'
const TOGGLED_MAX = 400
/** Each open folder is a question to the server. */
const FOLDERS_OPEN_AT_START = 10

export interface Toggles {
  /** The rows that were opened or closed, the last one last. */
  toggled: [key: string, isOpen: boolean][]
  /** What the person closed above what is open, or that itself, while it was open. */
  here: { of: string; closed: string[] } | null
}

export function togglesOf(value: string | null): Toggles {
  try {
    const { toggled, here } = JSON.parse(value ?? '{}') as { toggled?: unknown; here?: { of?: unknown; closed?: unknown } | null }
    const isToggle = (one: unknown): one is [string, boolean] => Array.isArray(one) && typeof one[0] === 'string' && typeof one[1] === 'boolean'
    return {
      toggled: Array.isArray(toggled) ? toggled.filter(isToggle).slice(-TOGGLED_MAX) : [],
      here: here && typeof here.of === 'string' && Array.isArray(here.closed) ? { of: here.of, closed: here.closed.filter((one): one is string => typeof one === 'string') } : null,
    }
  } catch {
    return { toggled: [], here: null }
  }
}

const isOnPath = (key: string, open: OpenRow | null): open is OpenRow => open !== null && (open.key === key || open.above.includes(key))
const closedAt = (state: Toggles, open: OpenRow): readonly string[] => (state.here?.of === open.key ? state.here.closed : [])
const withToggles = (state: Toggles, more: Toggles['toggled']): Toggles['toggled'] => [...state.toggled.filter(([key]) => !more.some(([one]) => one === key)), ...more].slice(-TOGGLED_MAX)

/** The folders that are open until somebody closes them: all of them where that makes few rows. `loose`: how many files are in none. */
export function openAtStart(folders: readonly Pick<KnowledgeFolder, 'id' | 'fileCount'>[], loose: number, of: TreeOf = OURS): readonly string[] {
  const rows = folders.reduce((sum, folder) => sum + 1 + folder.fileCount, loose)
  return folders.length <= FOLDERS_OPEN_AT_START && rows <= ROWS_OPEN_AT_START ? folders.map(({ id }) => folderKey(of, id)) : []
}

export function isRowOpen(state: Toggles, open: OpenRow | null, key: string, atStart: readonly string[] = []): boolean {
  if (isOnPath(key, open)) return !closedAt(state, open).includes(key)
  return state.toggled.findLast(([one]) => one === key)?.[1] ?? (key.startsWith('group:') || atStart.includes(key))
}

export function toggleRow(state: Toggles, open: OpenRow | null, key: string, isOpen: boolean): Toggles {
  const toggled = withToggles(state, [[key, isOpen]])
  if (!isOnPath(key, open)) return { ...state, toggled }
  const others = closedAt(state, open).filter((one) => one !== key)
  return { toggled, here: { of: open.key, closed: isOpen ? others : [...others, key] } }
}

/** Another one is open than `left`: its rows stay as they were. */
export function leaveRow(state: Toggles, left: OpenRow): Toggles {
  const path = isFileKey(left.key) ? left.above : [...left.above, left.key]
  return { toggled: withToggles(state, path.map((key) => [key, isRowOpen(state, left, key)])), here: null }
}

/** `atStart`: null until it is known. */
export function useOpenRows(projectId: string, open: OpenRow | null, atStart: readonly string[] | null): { isOpen(key: string): boolean; toggle(key: string, isOpen: boolean): void } {
  const [state, setState] = useState(() => togglesOf(read(projectId)))
  const [last, setLast] = useState(open)
  if (last !== open) {
    setLast(open)
    if (last && last.key !== open?.key) setState(leaveRow(state, last))
  }
  useEffect(() => write(projectId, state), [projectId, state])
  // what is open at the start stays so while the page shows, whatever is added meanwhile
  const [first, setFirst] = useState(atStart)
  if (first === null && atStart !== null) setFirst(atStart)
  const isOpen = useCallback((key: string) => isRowOpen(state, open, key, first ?? []), [state, open, first])
  const toggle = (key: string, isNowOpen: boolean) => setState((now) => toggleRow(now, open, key, isNowOpen))
  return { isOpen, toggle }
}

function read(projectId: string): string | null {
  try {
    return window.localStorage.getItem(PREFIX + projectId)
  } catch {
    return null
  }
}

function write(projectId: string, state: Toggles): void {
  try {
    window.localStorage.setItem(PREFIX + projectId, JSON.stringify(state))
  } catch {
    // a browser that keeps nothing opens the tree as at first
  }
}
