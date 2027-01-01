/**
 * A list to which the components of one page give their parts (PGE-2): the entries of the menu, the alerts of the panel.
 * What a component gives stands there for as long as the component does. Whoever draws the list is told when something in it
 * reads differently; what a press does is asked for at the press (`now`), so it is always what the component drew last.
 */
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react'

export type Maybe<T> = T | false | null | undefined

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export class PageList<T extends { id: string }> {
  private owners = new Map<string, { reads: string; items: readonly T[]; waits: boolean }>()
  private shown: readonly T[] = []
  private listeners = new Set<() => void>()

  /** The parts of `owner`, in place of those it gave before. `waits`: it does not know yet whether it has more. */
  give(owner: string, items: readonly T[], waits = false): void {
    const reads = JSON.stringify(items, (key, value: unknown) => (typeof value === 'function' || key === 'icon' ? undefined : value))
    const before = this.owners.get(owner)
    if (items.length > 0 || waits) this.owners.set(owner, { reads, items, waits })
    else this.owners.delete(owner)
    if (reads === (before?.reads ?? '[]') && waits === (before?.waits ?? false)) return
    this.shown = [...this.owners.values()].flatMap((given) => given.items)
    for (const listener of [...this.listeners]) listener()
  }

  /** The part with this id as its component drew it last. */
  now(id: string): T | undefined {
    for (const { items } of this.owners.values()) {
      const found = items.find((item) => item.id === id)
      if (found) return found
    }
    return undefined
  }

  list = (): readonly T[] => this.shown

  waits = (): boolean => [...this.owners.values()].some((given) => given.waits)

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

const never = () => () => {}
const nothing: readonly never[] = []
const none = () => nothing

export function usePageList<T extends { id: string }>(list: PageList<T> | null): readonly T[] {
  const read = list?.list ?? none
  return useSyncExternalStore(list?.subscribe ?? never, read, read)
}

const no = () => false

/** Whether a component of the page still asks what it has to give. */
export function usePageWaits<T extends { id: string }>(list: PageList<T> | null): boolean {
  const read = list?.waits ?? no
  return useSyncExternalStore(list?.subscribe ?? never, read, read)
}

/** `owner` is a name that nothing else on the page has. */
export function useGiven<T extends { id: string }>(list: PageList<T> | null, owner: string, items: ReadonlyArray<Maybe<T>>, waits = false): void {
  useBeforePaint(() => list?.give(owner, items.filter((item): item is T => Boolean(item)), waits))
  useBeforePaint(() => () => list?.give(owner, []), [list, owner])
}
