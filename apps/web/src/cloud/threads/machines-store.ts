/**
 * MCH-1: the machines of the threads of one workspace, as the panes of its threads show them (`threadMachines.list`, and `threadMachines.load` of those
 * that somebody looks at). One store per workspace, shared by every pane and card.
 *
 * It reads only while somebody looks and the page is in sight: every three seconds while a machine of theirs is on its way to another state, and the use of
 * a running one every five; every half a minute otherwise. A read that fails is tried again more and more seldom, and what is known stays.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { PlatformClient, ThreadMachine, ThreadMachineLoad } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'

export type MachinesClient = Pick<PlatformClient, 'call'>

export const MOVING_MS = 3_000
export const RUNNING_MS = 5_000
export const RESTING_MS = 30_000
export const FAILED_MAX_MS = 60_000

/** On its way to another state, so that the next answer is likely another one. */
const MOVING: ReadonlySet<ThreadMachine['state']> = new Set(['waiting', 'copying', 'starting', 'stopping', 'deleting'])

export interface MachinesState {
  /** By the id of their thread. */
  machines: ReadonlyMap<string, ThreadMachine>
  /** By the id of the machine: what it used when it was read last. */
  loads: ReadonlyMap<string, ThreadMachineLoad>
}

export interface MachinesStore {
  snapshot(): MachinesState
  subscribe(listener: () => void): () => void
  /** Reads while somebody looks at this thread; ends with the function that it gives. */
  watch(threadId: string): () => void
  /** Reads now; when a read runs already, once more after it, so that the answer is newer than this call. */
  load(): Promise<void>
  keep(machine: ThreadMachine, keep: boolean): Promise<void>
  stop(machine: ThreadMachine): Promise<void>
  start(machine: ThreadMachine): Promise<void>
  end(machine: ThreadMachine): Promise<void>
}

export interface MachinesStoreOptions {
  client: MachinesClient
  orgId: string
  workspaceId: string
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** Whether the page is in sight, and what calls when that changes. */
  visible?: () => boolean
  onVisible?: (listener: () => void) => () => void
}

const NOTHING: MachinesState = { machines: new Map(), loads: new Map() }

const pageIsVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
function whenVisible(listener: () => void): () => void {
  if (typeof document === 'undefined') return () => undefined
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

export function createMachinesStore(o: MachinesStoreOptions): MachinesStore {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const visible = o.visible ?? pageIsVisible
  const onVisible = o.onVisible ?? whenVisible
  const params = { orgId: o.orgId, workspaceId: o.workspaceId }
  const listeners = new Set<() => void>()
  /** How many look at each thread. */
  const watched = new Map<string, number>()
  let state = NOTHING
  let timer: unknown = null
  let running: Promise<void> | null = null
  let again: Promise<void> | null = null
  let failures = 0
  let stopVisible: (() => void) | null = null

  const set = (next: MachinesState) => {
    state = next
    for (const l of listeners) l()
  }
  const clear = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }
  const looked = () => [...watched.keys()].flatMap((id) => state.machines.get(id) ?? [])
  const pause = (): number => {
    const machines = looked()
    const usual = machines.some((m) => MOVING.has(m.state)) ? MOVING_MS : machines.some((m) => m.state === 'running') ? RUNNING_MS : RESTING_MS
    return failures === 0 ? usual : Math.min(FAILED_MAX_MS, usual * 2 ** Math.min(failures, 5))
  }
  const schedule = () => {
    clear()
    if (watched.size === 0 || !visible()) return
    timer = setTimer(() => {
      timer = null
      void load()
    }, pause())
  }
  /** What a machine uses is less than its state: when it cannot be read, the bars go, and the card stays. */
  const loadOf = async (machine: ThreadMachine): Promise<[string, ThreadMachineLoad] | null> => {
    try {
      const { load: now } = await o.client.call('threadMachines.load', { params: { ...params, machineId: machine.id } })
      return now && [machine.id, now]
    } catch {
      return null
    }
  }
  const read = async (): Promise<void> => {
    clear()
    try {
      const { items } = await o.client.call('threadMachines.list', { params })
      const machines = new Map(items.map((m) => [m.threadId, m]))
      const loads = await Promise.all([...watched.keys()].flatMap((id) => machines.get(id) ?? []).filter((m) => m.state === 'running').map(loadOf))
      failures = 0
      set({ machines, loads: new Map(loads.filter((l) => l !== null)) })
    } catch (error) {
      failures++
      const code = codeOf(error)
      if (code === 'not_found' || code === 'forbidden') set(NOTHING)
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
  const took = async (answer: Promise<{ machine: ThreadMachine }>) => {
    try {
      const { machine } = await answer
      set({ ...state, machines: new Map(state.machines).set(machine.threadId, machine) })
    } finally {
      void load()
    }
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    watch(threadId) {
      const isFirst = watched.size === 0
      const isNew = !watched.has(threadId)
      watched.set(threadId, (watched.get(threadId) ?? 0) + 1)
      if (isFirst)
        stopVisible = onVisible(() => {
          if (visible()) void load()
          else clear()
        })
      if (isNew && visible()) void load()
      return () => {
        const left = (watched.get(threadId) ?? 1) - 1
        if (left > 0) watched.set(threadId, left)
        else watched.delete(threadId)
        if (watched.size > 0) return
        clear()
        stopVisible?.()
        stopVisible = null
      }
    },
    load,
    keep: (machine, keep) => took(o.client.call('threadMachines.update', { params: { ...params, machineId: machine.id }, body: { keep } })),
    stop: (machine) => took(o.client.call('threadMachines.stop', { params: { ...params, machineId: machine.id } })),
    start: (machine) => took(o.client.call('threadMachines.start', { params, body: { threadId: machine.threadId } })),
    end: (machine) => took(o.client.call('threadMachines.end', { params: { ...params, machineId: machine.id }, body: { now: true } })),
  }
}

export interface ThreadMachineNow {
  machine: ThreadMachine | null
  load: ThreadMachineLoad | null
}

const NO_MACHINE: ThreadMachineNow = { machine: null, load: null }

/** The machine of this thread, read while the component shows. `store` null: nothing is read. */
export function useThreadMachine(store: MachinesStore | null, threadId: string): ThreadMachineNow {
  const state = useSyncExternalStore(store?.subscribe ?? NEVER, store?.snapshot ?? nothing, store?.snapshot ?? nothing)
  useEffect(() => store?.watch(threadId), [store, threadId])
  const machine = state.machines.get(threadId)
  return machine ? { machine, load: state.loads.get(machine.id) ?? null } : NO_MACHINE
}
const NEVER = () => () => undefined
const nothing = () => NOTHING
