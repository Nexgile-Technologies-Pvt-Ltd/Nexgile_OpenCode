/**
 * What a person began in a work item and what is not stored of it (WRK-1). Beside a list the item is drawn anew whenever another one
 * takes its place, so its half-written comment, the text that is being edited and a change that was refused are kept here, outside of
 * what is drawn: they are there again when the person comes back to the item. The page of one item has a memory of its own.
 *
 * - `useKept(name, start)` is `useState` for such a text. Its setter works on, also after another item came: a comment that is
 *   stored a moment later is taken out of its box all the same.
 * - `ItemMemories` has one memory for each item of a list. It says whether anything would be lost when the sheet closes, and
 *   which changes failed after the person had gone on.
 * - A change that is refused when its page is not open any more (a field saves when it is left, also by a link) is said in the corner, and
 *   its memory waits for the person: the item has their words again, with Retry, wherever they open it next (`waiting`).
 */
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { takeBackUnsaved, tellUnsaved } from '../components/unsaved-elsewhere'
import { SaveTurns } from '../hooks/save-turns'
import { workItemPath } from '../paths'
import type { WorkItemProblem } from './errors'
import type { ItemChange } from './model'

interface Kept {
  value: unknown
  /** The person wrote something in it: it would be lost. An edit that was only opened is no loss. */
  isWritten: boolean
}

interface MemoryState {
  kept: ReadonlyMap<string, Kept>
  /** A change is on its way. */
  isSaving: boolean
  /** Why the last change was not stored. */
  problem: WorkItemProblem | null
  /** What failed and sets no field, such as a link: Retry does it again. After a conflict it is given the version that was read again. */
  failed: ((fresh?: number) => Promise<unknown>) | null
  /** What the change that failed asked to be told once it is stored. */
  told: (() => void) | null
  /** The changes of fields that are on their way, which the item shows at once. */
  sending: readonly Sending[]
}

/** `until`: the version that has the change, as soon as it is stored; an item that was read since does not need it any more. */
export interface Sending {
  fields: ItemChange
  until: number | null
}

const NOTHING: MemoryState = { kept: new Map(), isSaving: false, problem: null, failed: null, told: null, sending: [] }

export class ItemMemory {
  /** The changes of the fields, one after the other, and those of them that were refused. */
  readonly turns = new SaveTurns<ItemChange, WorkItemProblem>([['status', 'statusId', 'blockedReason']])
  private state = NOTHING
  private readonly listeners = new Set<() => void>()

  constructor(private onChange: () => void = () => {}) {}

  /** The memory goes on in another list, or on the page of the item. */
  moveTo(onChange: () => void): void {
    this.onChange = onChange
  }

  now = (): MemoryState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  set(next: Partial<MemoryState>): void {
    this.state = { ...this.state, ...next }
    for (const listener of [...this.listeners]) listener()
    this.onChange()
  }

  read<V>(name: string, start: V): V {
    const kept = this.state.kept.get(name)
    return kept ? (kept.value as V) : start
  }

  /** A change goes on its way. What it returns says how it went: the version that has it, or null when it was refused. */
  send(fields: ItemChange): (until: number | null) => void {
    const own: Sending = { fields, until: null }
    this.set({ sending: [...this.state.sending, own] })
    return (until) => this.set({ sending: this.state.sending.flatMap((one) => (one !== own ? [one] : until === null ? [] : [{ fields, until }])) })
  }

  keep(name: string, value: unknown, start: unknown, isWritten: boolean): void {
    if (Object.is(this.read(name, start), value)) return
    const kept = new Map(this.state.kept)
    if (Object.is(value, start)) kept.delete(name)
    else kept.set(name, { value, isWritten })
    this.set({ kept })
  }

  /** The fields and texts that were not stored are given up, and what else the person began stays. */
  giveUp(): void {
    const texts = Object.keys(this.turns.unstored?.change.description ?? {})
    this.turns.forget()
    this.set({ problem: null, failed: null, told: null, kept: new Map([...this.state.kept].filter(([name]) => !texts.includes(name))) })
  }

  /** Everything that was begun goes, except a change that is on its way: when that one is refused, it is said. */
  forget(): void {
    this.turns.forget()
    this.set({ ...NOTHING, isSaving: this.turns.busy })
  }

  /** Something would be lost. */
  get isBegun(): boolean {
    return this.turns.unstored !== null || [...this.state.kept.values()].some((kept) => kept.isWritten)
  }
}

export interface LeftBehind {
  key: string
  problem: WorkItemProblem
}

interface MemoriesState {
  isBegun: boolean
  /** The items with a change that was not stored. */
  refused: readonly LeftBehind[]
}

/** What was refused after its page had gone, by organisation and item. */
const waiting = new Map<string, ItemMemory>()

export class ItemMemories {
  private readonly all = new Map<string, ItemMemory>()
  private readonly listeners = new Set<() => void>()
  private state: MemoriesState = { isBegun: false, refused: [] }
  private isAway = false

  /** `org`: whose items they are, for what is refused after the page has gone. */
  constructor(
    private readonly org: { orgId: string; slug: string } | null = null,
    private readonly tell = tellUnsaved,
    private readonly takeBack = takeBackUnsaved,
  ) {}

  now = (): MemoriesState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  of(key: string): ItemMemory {
    let memory = this.all.get(key)
    if (memory) return memory
    memory = waiting.get(this.nameOf(key))
    if (memory) {
      memory.moveTo(() => this.changed())
      // It is drawn now, and the list around it is told after that
      queueMicrotask(() => {
        this.takeBack(key)
        this.changed()
      })
    } else memory = new ItemMemory(() => this.changed())
    this.all.set(key, memory)
    return memory
  }

  /** The page is open. */
  arrive(): void {
    this.isAway = false
  }

  /** The page goes. What is refused by now was said on it, and the person was asked; what is still on its way is said elsewhere. */
  leave(): void {
    this.isAway = true
    for (const [key, memory] of this.all) if (waiting.get(this.nameOf(key)) === memory) waiting.delete(this.nameOf(key))
  }

  /** The sheet closed, and the person knows that what was begun is lost. */
  forget(): void {
    for (const memory of this.all.values()) memory.forget()
  }

  private nameOf(key: string): string {
    return `${this.org?.orgId ?? ''}:${key}`
  }

  private changed(): void {
    const all = [...this.all]
    const before = this.state.refused
    this.state = {
      isBegun: all.some(([, memory]) => memory.isBegun),
      refused: all.flatMap(([key, memory]) => (memory.now().problem ? [{ key, problem: memory.now().problem! }] : [])),
    }
    for (const listener of [...this.listeners]) listener()
    if (!this.isAway || !this.org) return
    for (const { key, problem } of this.state.refused) {
      if (before.some((one) => one.key === key && one.problem === problem)) continue
      waiting.set(this.nameOf(key), this.of(key))
      // the key of an item begins with the key of its project
      this.tell({ orgId: this.org.orgId, name: key, problem, path: workItemPath(this.org.slug, key.slice(0, key.lastIndexOf('-')), key) })
    }
  }
}

/** The changes that an item of this version does not have yet, as one. */
export function onTheirWay(sending: readonly Sending[], version: number): ItemChange | null {
  const open = sending.filter(({ until }) => until === null || version < until)
  if (open.length === 0) return null
  return open.reduce<ItemChange>((all, { fields }) => ({ ...all, ...fields, ...(all.description || fields.description ? { description: { ...all.description, ...fields.description } } : {}) }), {})
}

/** The memories of a list, for as long as the list is there. */
export function useItemMemories(org: { orgId: string; slug: string }): ItemMemories {
  const [memories] = useState(() => new ItemMemories({ orgId: org.orgId, slug: org.slug }))
  useEffect(() => {
    memories.arrive()
    return () => memories.leave()
  }, [memories])
  return memories
}

export const useMemoriesNow = (memories: ItemMemories): MemoriesState => useSyncExternalStore(memories.subscribe, memories.now, memories.now)
export const useMemoryNow = (memory: ItemMemory): MemoryState => useSyncExternalStore(memory.subscribe, memory.now, memory.now)

/** The memory of the item that is drawn. */
export const ItemMemoryContext = createContext<ItemMemory | null>(null)

/** `useState` for what a person begins in an item; `isWritten` says when it would be a loss (always, without it). */
export function useKept<V>(name: string, start: V, isWritten: (value: V) => boolean = () => true): [V, (next: V | ((now: V) => V)) => void] {
  const [own] = useState(() => new ItemMemory())
  const memory = useContext(ItemMemoryContext) ?? own
  const kept = useMemoryNow(memory).kept.get(name)
  const set = useCallback((next: V | ((now: V) => V)) => {
    const value = typeof next === 'function' ? (next as (now: V) => V)(memory.read(name, start)) : next
    memory.keep(name, value, start, isWritten(value))
    // `start` and `isWritten` are the same for as long as the name is
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memory, name])
  return [kept ? (kept.value as V) : start, set]
}
