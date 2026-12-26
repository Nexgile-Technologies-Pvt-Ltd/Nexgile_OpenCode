import { useEffect, useState } from 'react'
import { isFocusLost } from '@nexgile/ui/focus-soon'

/**
 * The saves of a page whose fields save one by one, one after the other. A field stays usable while another one is on
 * its way: turned off for that moment, it lost the focus (or swallowed the click), and what the person typed next went
 * nowhere, without a word.
 *
 * - Each save starts when those before it are answered.
 * - A save names the version that its field began from. The versions that the page's own saves made since then are no
 *   conflict; one that somebody else made in between still is.
 * - A save that fails is not forgotten when one behind it succeeds: `failed` stays true until all of them are answered.
 * - The fields that were not stored are kept (`unstored`), so that the page goes on saying so, until they are stored, set
 *   anew or given up. The field still shows what the person typed: a message that the next save took away left them in
 *   the belief that it is stored.
 * - Why each of them was refused is kept with it (`reasons`): when a save behind it succeeds, or another one that was
 *   refused too is answered, the page says again why the rest is not stored, not why the last one was refused.
 */
export class SaveTurns<C extends object = Record<string, unknown>, W = unknown> {
  /** `together`: fields that are one choice, such as a status and its reason. Setting one of them sets them all anew. */
  constructor(private readonly together: readonly (readonly (keyof C & string)[])[] = []) {}

  private open: { change: C; version: number } | null = null
  private refusals: { change: object; reason: W }[] = []
  private last: Promise<unknown> = Promise.resolve()
  private waiting = 0
  private hasFailed = false
  private readonly made = new Map<number, number>()

  /** A save is on its way, or waits for its turn. */
  get busy(): boolean {
    return this.waiting > 0
  }

  /** One of the saves that belong together (each began before the one before it was answered) was not stored. */
  get failed(): boolean {
    return this.hasFailed
  }

  /** Runs `save` when it is its turn. It answers whether it was stored. */
  async take(save: () => Promise<boolean>): Promise<boolean> {
    if (!this.busy) this.hasFailed = false
    this.waiting += 1
    const turn = this.last.then(save)
    this.last = turn.catch(() => undefined)
    let isStored = false
    try {
      isStored = await turn
      return isStored
    } finally {
      this.waiting -= 1
      if (!isStored) this.hasFailed = true
    }
  }

  /** The fields that were not stored, as one change to send again, and the version that the first of them began from. */
  get unstored(): { readonly change: C; readonly version: number } | null {
    return this.open
  }

  /** Why what is `unstored` was refused, the last refusal last. */
  get reasons(): readonly W[] {
    return this.refusals.map(refusal => refusal.reason)
  }

  /** `change`, whose fields began from the version `seen`, was not stored. */
  refused(change: C, seen: number, ...reason: W[]): void {
    const version = this.open?.version ?? seen
    this.settled(change)
    this.open = { change: this.open ? both(this.open.change, change) : change, version }
    this.refusals = [...this.refusals, ...reason.map(why => ({ change, reason: why }))]
  }

  /** These fields are stored, or back at what is stored: what was not stored of them before does not count any more. */
  settled(change: Partial<C>): void {
    if (!this.open) return
    const again = this.together.filter(fields => fields.some(field => field in change)).flat()
    const answered = { ...Object.fromEntries(again.map(field => [field, null])), ...change }
    const left = without(this.open.change, answered)
    this.open = left && { ...this.open, change: left as C }
    this.refusals = this.refusals.flatMap(({ change: refused, reason }) => {
      const rest = without(refused, answered)
      return rest ? [{ change: rest, reason }] : []
    })
  }

  /** The person gives up what was not stored. */
  forget(): void {
    this.open = null
    this.refusals = []
  }

  /** The version to name for a field that began from `seen`. */
  version(seen: number): number {
    let version = seen
    for (let next = this.made.get(version); next !== undefined; next = this.made.get(version)) version = next
    return version
  }

  /** A save that named `named` is stored as `stored`. More than one step means that somebody else was there too. */
  stored(named: number, stored: number): void {
    if (stored === named + 1) this.made.set(named, stored)
  }
}

/** What a page says of `reasons`: a conflict first, for its answer sends the others too. Otherwise the last refusal. */
export const toAnswer = <W extends { conflict?: boolean }>(reasons: readonly W[]): W | null => reasons.find(reason => reason.conflict) ?? reasons.at(-1) ?? null

type Fields = Record<string, unknown>
/** A field with fields of its own, such as the parts of a description: each of them is set by itself. */
const hasFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Two changes as one: the later one wins in a field that both name. */
function both<C extends object>(first: C, second: C): C {
  const out = { ...first } as Fields
  for (const [field, value] of Object.entries(second)) out[field] = hasFields(value) && hasFields(out[field]) ? { ...out[field], ...value } : value
  return out as C
}

/** What `change` says of fields that `other` does not name, or null for nothing. */
function without(change: object, other: Fields): Fields | null {
  const left: Fields = {}
  for (const [field, value] of Object.entries(change)) {
    if (!(field in other)) left[field] = value
    else if (hasFields(value) && hasFields(other[field])) {
      const rest = without(value, other[field])
      if (rest) left[field] = rest
    }
  }
  return Object.keys(left).length > 0 ? left : null
}

export function useSaveTurns<C extends object = Record<string, unknown>, W = unknown>(together?: readonly (readonly (keyof C & string)[])[]): SaveTurns<C, W> {
  const [turns] = useState(() => new SaveTurns<C, W>(together))
  return turns
}

/**
 * For a page that gives up what was not stored. With the number as `key`, it is drawn anew each time, and every field
 * shows what is stored. The button that was pressed is gone with its message, so the focus goes to `field`.
 */
export function useDrawnAnew(field: string): [number, () => void] {
  const [drawn, setDrawn] = useState(0)
  useEffect(() => {
    if (drawn > 0 && isFocusLost()) document.querySelector<HTMLElement>(field)?.focus()
  }, [drawn, field])
  return [drawn, () => setDrawn(n => n + 1)]
}
