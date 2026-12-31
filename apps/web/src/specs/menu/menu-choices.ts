/**
 * SHL-1: what a person chose for the side menu of a project, kept in this browser (`localStorage`) and nowhere else:
 *
 * - whether it is folded, for all their projects (`nexgile.specs.menu.<userId>`);
 * - the tools they pinned to it, for each project (`nexgile.specs.pins.<userId>.<orgId>.<projectId>`), three at most;
 * - the tool that they opened last, for each project (`nexgile.specs.lastTool.<userId>.<orgId>.<projectId>`): it stays in the menu until they
 *   open another one;
 * - when they opened which of the tools that stood below the list of features (`nexgile.specs.featureTools.<userId>.<orgId>.<projectId>`, EAS-1):
 *   those of the last month stay near that list, three at most;
 * - whether `G` and a letter open a place (`nexgile.specs.letterKeys.<userId>`);
 * - whether the steps to get started stand beside the pages of a project (`nexgile.specs.firstSteps.<userId>.<orgId>.<projectId>`, HLP-1).
 *
 * Another tab of the browser follows a change, and signing out keeps them. A browser that refuses storage keeps them until the page is
 * loaded again. A pinned tool that the person has no longer is not shown and not forgotten: it is back when they have it again.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { safeStorage } from '../agent/chat/drawer-state'
import { serverNow } from '../../server-clock'
import { FEATURE_TOOLS, TOOL_GROUPS, type PlaceId } from '../components/project-places'

/** All tools says this number in words. */
export const MAX_PINS = 3

const listeners = new Set<() => void>()
/** What the browser refused to keep. */
const onlyHere = new Map<string, string>()

function read(key: string): string | null {
  const here = onlyHere.get(key)
  if (here !== undefined) return here
  try {
    return safeStorage()?.getItem(key) ?? null
  } catch {
    return null
  }
}

function keep(key: string, value: string): void {
  try {
    const storage = safeStorage()
    if (!storage) throw new Error('no storage')
    storage.setItem(key, value)
    onlyHere.delete(key)
  } catch {
    onlyHere.set(key, value)
  }
  for (const tell of [...listeners]) tell()
}

function subscribe(tell: () => void): () => void {
  listeners.add(tell)
  window.addEventListener('storage', tell)
  return () => {
    listeners.delete(tell)
    window.removeEventListener('storage', tell)
  }
}

/** The value under `key` (null: nothing kept, or nobody is signed in), and how to change it. */
export function useKept(key: string | null): [string | null, (value: string) => void] {
  const value = useSyncExternalStore(subscribe, () => (key ? read(key) : null), () => null)
  return [value, useCallback((next: string) => void (key && keep(key, next)), [key])]
}

export function useMenuFolded(userId: string | null): [boolean, (folded: boolean) => void] {
  const [value, set] = useKept(userId && `nexgile.specs.menu.${userId}`)
  return [value === 'folded', useCallback((folded: boolean) => set(folded ? 'folded' : 'open'), [set])]
}

/** On, until the person says otherwise: somebody who speaks to their computer may press letters without wanting to. */
export function useLetterKeysOn(userId: string | null): [boolean, (on: boolean) => void] {
  const [value, set] = useKept(userId && `nexgile.specs.letterKeys.${userId}`)
  return [value !== 'off', useCallback((on: boolean) => set(on ? 'on' : 'off'), [set])]
}

/** `finished`: the person saw the sixth step done, or came when the project had finished work already. The entry is no longer in the menu. */
export type StepsChoice = 'open' | 'closed' | 'finished'
export interface PersonInProject {
  userId: string | null
  orgId: string
  projectId: string | null
}
const stepsKey = (at: PersonInProject) => at.userId && at.projectId && `nexgile.specs.firstSteps.${at.userId}.${at.orgId}.${at.projectId}`

/** HLP-1: closed until the person opens them; whoever makes a project finds them open. */
export function useStepsChoice(at: PersonInProject): [StepsChoice, (choice: StepsChoice) => void] {
  const [value, set] = useKept(stepsKey(at) || null)
  return [value === 'open' || value === 'finished' ? value : 'closed', set]
}

const TOOLS: ReadonlySet<PlaceId> = new Set(TOOL_GROUPS.flatMap(group => group.places))

/** The pinned tools in what was kept, in the order they were pinned; anything else in it is left out. */
export function pinsIn(kept: string | null): PlaceId[] {
  try {
    const value: unknown = JSON.parse(kept ?? '[]')
    return Array.isArray(value) ? [...new Set(value as PlaceId[])].filter(id => TOOLS.has(id)) : []
  } catch {
    return []
  }
}

const lastToolKey = (at: PersonInProject) => at.userId && at.projectId && `nexgile.specs.lastTool.${at.userId}.${at.orgId}.${at.projectId}`

/** The tool that is in the menu though nobody pinned it: the one that is open, then the one that was open last. */
export function useLastTool(at: PersonInProject, current: PlaceId | null, pinned: readonly PlaceId[]): PlaceId | null {
  const [value, set] = useKept(lastToolKey(at) || null)
  const opened = current !== null && TOOLS.has(current) && !pinned.includes(current) ? current : null
  useEffect(() => {
    if (opened !== null && opened !== value) set(opened)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when a tool is opened here, not when another tab opened one
  }, [opened, set])
  return opened ?? (TOOLS.has(value as PlaceId) ? (value as PlaceId) : null)
}

export interface Pins {
  /** The pinned tools that the person has, three at most. */
  shown: readonly PlaceId[]
  isFull: boolean
  /** Pins a tool or takes it from the menu; false when three are there already. */
  toggle(id: PlaceId): boolean
}

/** `has`: the places that the person has now. */
export function pinsOf(kept: readonly PlaceId[], has: (id: PlaceId) => boolean): PlaceId[] {
  return kept.filter(has).slice(0, MAX_PINS)
}

export function usePins(at: PersonInProject, has: (id: PlaceId) => boolean): Pins {
  const [kept, set] = useKept(at.userId && at.projectId && `nexgile.specs.pins.${at.userId}.${at.orgId}.${at.projectId}`)
  const [last, setLast] = useKept(lastToolKey(at) || null)
  return useMemo(() => {
    const pins = pinsIn(kept)
    const shown = pinsOf(pins, has)
    return {
      shown,
      isFull: shown.length >= MAX_PINS,
      toggle: (id) => {
        const isPinned = shown.includes(id)
        if (!isPinned && shown.length >= MAX_PINS) return false
        // whoever takes a tool from the menu does not find it there as the last one
        if (isPinned && last === id) setLast('')
        set(JSON.stringify(isPinned ? pins.filter(pin => pin !== id) : [...pins.filter(pin => pin !== id), id]))
        return true
      },
    }
  }, [kept, set, last, setLast, has])
}

// ── the tools of the features (EAS-1) ─────────────────────────────────────────

/** How long a tool stays near after it was opened: a month. */
const NEAR_DAYS = 31
export const MAX_NEAR = 3
const NEAR: ReadonlySet<PlaceId> = new Set<PlaceId>(['parity', ...FEATURE_TOOLS])
const nearKey = (at: PersonInProject) => at.userId && at.projectId && `nexgile.specs.featureTools.${at.userId}.${at.orgId}.${at.projectId}`

/** When each was opened last, in what was kept (milliseconds); anything else in it is left out. */
export function openedIn(kept: string | null): Map<PlaceId, number> {
  try {
    const value: unknown = JSON.parse(kept ?? '{}')
    return new Map(value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([id, at]): Array<[PlaceId, number]> => (NEAR.has(id as PlaceId) && Number.isFinite(at) ? [[id as PlaceId, at as number]] : [])) : [])
  } catch {
    return new Map()
  }
}

/** Those of the last month that the person has, the one that was opened last first, three at most. */
export const nearOf = (opened: ReadonlyMap<PlaceId, number>, has: (id: PlaceId) => boolean, now: number): PlaceId[] =>
  [...opened].filter(([id, at]) => has(id) && now - at < NEAR_DAYS * 86_400_000).sort((a, b) => b[1] - a[1]).slice(0, MAX_NEAR).map(([id]) => id)

/** The tools of the features that the person opened, and how to say that one is opened now. */
export function useFeatureTools(at: PersonInProject): [ReadonlyMap<PlaceId, number>, (id: PlaceId) => void] {
  const key = nearKey(at) || null
  const [kept] = useKept(key)
  return [useMemo(() => openedIn(kept), [kept]), useCallback((id: PlaceId) => void (key && NEAR.has(id) && keep(key, JSON.stringify({ ...Object.fromEntries(openedIn(read(key))), [id]: serverNow() }))), [key])]
}
