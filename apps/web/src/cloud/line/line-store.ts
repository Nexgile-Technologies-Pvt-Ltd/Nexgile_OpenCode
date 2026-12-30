/**
 * TIM-4: the line for a free workspace as the pages show it (`workspaces.line`, and in a project `specs.projects.workspaceLine`, which guests of the
 * project read too): who has the workspaces, and what of the person waits.
 *
 * One store per page of answers (an organisation, or one of its projects), shared by every card and dialog that shows it. It asks again every five
 * seconds while something of the person waits or a dialog is open (`now`), every half a minute where a page only wants to know whether something waits
 * (`seldom`), and not at all while nobody looks. A read that fails is tried again more and more seldom, and what is known stays.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { PlatformClient, WorkspaceLine } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { agentsProblem, type AgentsProblem } from '../agents/agents-errors'

export type LineClient = Pick<PlatformClient, 'call'>
export type LineOften = 'now' | 'seldom'

export const LINE_NOW_MS = 5_000
export const LINE_SELDOM_MS = 30_000
export const LINE_FAILED_MAX_MS = 60_000

export interface LineState {
  line: WorkspaceLine | null
  /** The last read failed; `line` is what was known before. */
  problem: AgentsProblem | null
  isReading: boolean
  /** `specs.full_depth` is off, or the person may not read it: there is nothing to show. */
  isOff: boolean
}

export interface LineStore {
  snapshot(): LineState
  subscribe(listener: () => void): () => void
  /** Reads while somebody watches; ends with the function that it gives. */
  watch(often: LineOften): () => void
  /** Reads now; when a read runs already, once more after it, so that the answer is newer than this call. */
  load(): Promise<void>
}

export interface LineStoreOptions {
  client: LineClient
  orgId: string
  projectId: string | null
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** Whether the page is in sight. */
  visible?: () => boolean
  /** Calls when that changes. */
  onVisible?: (listener: () => void) => () => void
}

const NOTHING: LineState = { line: null, problem: null, isReading: false, isOff: false }

const pageIsVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
function whenVisible(listener: () => void): () => void {
  if (typeof document === 'undefined') return () => undefined
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

export function createLineStore(o: LineStoreOptions): LineStore {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const visible = o.visible ?? pageIsVisible
  const onVisible = o.onVisible ?? whenVisible
  const listeners = new Set<() => void>()
  const watchers = new Set<{ often: LineOften }>()
  let state = NOTHING
  let timer: unknown = null
  let running: Promise<void> | null = null
  let again: Promise<void> | null = null
  let failures = 0
  let stopVisible: (() => void) | null = null

  const set = (patch: Partial<LineState>) => {
    state = { ...state, ...patch }
    for (const l of listeners) l()
  }
  const stop = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }
  const pause = (): number => {
    const isNow = [...watchers].some((w) => w.often === 'now') || (state.line?.mine.length ?? 0) > 0
    const usual = isNow && !state.isOff ? LINE_NOW_MS : LINE_SELDOM_MS
    return failures === 0 ? usual : Math.min(LINE_FAILED_MAX_MS, usual * 2 ** Math.min(failures, 5))
  }
  const schedule = () => {
    stop()
    if (watchers.size === 0 || !visible()) return
    timer = setTimer(() => {
      timer = null
      void load()
    }, pause())
  }
  const read = async (): Promise<void> => {
    stop()
    set({ isReading: true })
    try {
      const line = o.projectId === null
        ? await o.client.call('workspaces.line', { params: { orgId: o.orgId } })
        : await o.client.call('specs.projects.workspaceLine', { params: { orgId: o.orgId, projectId: o.projectId } })
      failures = 0
      set({ line, problem: null, isReading: false, isOff: false })
    } catch (error) {
      failures++
      const code = codeOf(error)
      const isOff = code === 'feature_disabled' || code === 'forbidden' || code === 'not_found'
      set({ isReading: false, isOff, ...(isOff ? { line: null } : {}), problem: agentsProblem(error) })
    }
  }
  const load = (): Promise<void> => {
    if (running) {
      again ??= running.then(() => {
        again = null
        return load()
      })
      return again
    }
    running = read().finally(() => {
      running = null
      schedule()
    })
    return running
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    watch(often) {
      const one = { often }
      const isFirst = watchers.size === 0
      watchers.add(one)
      if (isFirst)
        stopVisible = onVisible(() => {
          if (visible()) void load()
          else stop()
        })
      if (visible() && (isFirst || often === 'now')) void load()
      return () => {
        watchers.delete(one)
        if (watchers.size > 0) return
        stop()
        stopVisible?.()
        stopVisible = null
      }
    },
    load,
  }
}

const stores = new WeakMap<LineClient, Map<string, LineStore>>()

export function lineStoreFor(client: LineClient, orgId: string, projectId: string | null): LineStore {
  let byPlace = stores.get(client)
  if (!byPlace) {
    byPlace = new Map()
    stores.set(client, byPlace)
  }
  const key = `${orgId}:${projectId ?? ''}`
  let store = byPlace.get(key)
  if (!store) {
    store = createLineStore({ client, orgId, projectId })
    byPlace.set(key, store)
  }
  return store
}

const NO_STORE: LineStore = { snapshot: () => NOTHING, subscribe: () => () => {}, watch: () => () => {}, load: async () => {} }

/** The line, read while the component shows. `often` null, or no client: nothing is read. */
export function useWorkspaceLine(client: LineClient | null, orgId: string, projectId: string | null, often: LineOften | null): LineState & { load(): Promise<void> } {
  const store = client && often ? lineStoreFor(client, orgId, projectId) : NO_STORE
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => (often ? store.watch(often) : undefined), [store, often])
  return { ...state, load: store.load }
}
