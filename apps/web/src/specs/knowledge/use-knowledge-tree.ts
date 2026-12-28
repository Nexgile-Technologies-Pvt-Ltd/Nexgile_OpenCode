/** KNW-1: the tree of a project's knowledge for the page that shows it: kept up to date, with the rows that the person opened. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { KNOWLEDGE_POLL_MS } from './model'
import type { OpenRow } from './tree-model'
import { isOnItsWay, knowledgeTreeStore, type KnowledgeTreeData, type KnowledgeTreeStore } from './tree-store'

/** What no event tells of: a file whose last day is over, a connection that was paused in the settings. */
const TREE_REFRESH_MS = 60_000

/** `isOn` false: for who sees a part of the project only, there is no tree. */
export function useKnowledgeTree(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, isOn: boolean): { data: KnowledgeTreeData; store: KnowledgeTreeStore } {
  const store = useMemo(() => knowledgeTreeStore(client, orgId, projectId), [client, orgId, projectId])
  const data = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => {
    if (isOn) void store.refresh()
  }, [store, isOn])
  useProjectEvents(orgId, isOn ? projectId : null, useCallback(() => store.refreshSoon(), [store]))
  usePeriodicRefresh(() => isOn && store.refreshSoon(), TREE_REFRESH_MS)
  // the number and the files are read one after the other: what is on its way can be told by either alone
  const isReading = isOn && ((data.place?.reading ?? 0) > 0 || [...data.levels.values()].some(({ items }) => items.some(isOnItsWay)))
  useEffect(() => {
    if (!isReading) return
    const timer = setInterval(() => void store.refreshWaiting(), KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [store, isReading])
  return { data, store }
}

// ---- which rows are open ----

const PREFIX = 'nexgile.specs.knowledge:'
const TOGGLED_MAX = 400

interface Toggles {
  /** The rows that the person opened or closed, the last one last. */
  toggled: [key: string, isOpen: boolean][]
  /** What they closed above what is open, or that itself, while it was open. Another page forgets it. */
  here: { of: string; closed: string[] } | null
}
const NOTHING: Toggles = { toggled: [], here: null }

function togglesOf(value: string | null): Toggles {
  try {
    const { toggled, here } = JSON.parse(value ?? '{}') as { toggled?: unknown; here?: { of?: unknown; closed?: unknown } | null }
    const isToggle = (one: unknown): one is [string, boolean] => Array.isArray(one) && typeof one[0] === 'string' && typeof one[1] === 'boolean'
    return {
      toggled: Array.isArray(toggled) ? toggled.filter(isToggle).slice(-TOGGLED_MAX) : [],
      here: here && typeof here.of === 'string' && Array.isArray(here.closed) ? { of: here.of, closed: here.closed.filter((one): one is string => typeof one === 'string') } : null,
    }
  } catch {
    return NOTHING
  }
}

/** The groups are open at the start, folders and sources are closed. What is above the open file is open until the person closes it here. */
export function useOpenRows(projectId: string, open: OpenRow | null): { isOpen(key: string): boolean; toggle(key: string, isOpen: boolean): void } {
  const [state, setState] = useState(() => togglesOf(read(projectId)))
  const isOpen = useCallback(
    (key: string) => {
      if (open && (open.key === key || open.above.includes(key))) return !(state.here?.of === open.key && state.here.closed.includes(key))
      return state.toggled.findLast(([one]) => one === key)?.[1] ?? key.startsWith('group:')
    },
    [state, open],
  )
  const toggle = (key: string, isNowOpen: boolean) => {
    const next: Toggles = { toggled: [...state.toggled.filter(([one]) => one !== key), [key, isNowOpen] as [string, boolean]].slice(-TOGGLED_MAX), here: state.here }
    if (open && (open.key === key || open.above.includes(key))) {
      const closed = state.here?.of === open.key ? state.here.closed.filter((one) => one !== key) : []
      next.here = { of: open.key, closed: isNowOpen ? closed : [...closed, key] }
    }
    setState(next)
    write(projectId, next)
  }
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
