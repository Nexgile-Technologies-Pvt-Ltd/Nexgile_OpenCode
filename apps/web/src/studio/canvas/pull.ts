/**
 * Pulling a step to another place (#1506), without a page: which step is held, over which place, and what each place says to it.
 *
 * A place is one of those of "Move to…", and what refuses a step there is the command itself. That costs a few milliseconds for each place,
 * and a workflow can have hundreds, so they are asked a few at a time (`ask`), and a place has its light as soon as it has said yes.
 */
import type { PictureStep } from '@nexgile/agent-picture'

export interface PullPlace {
  key: string
  /** The lane by its key, and the step before the place. Null: the place is the first one of the lane. */
  lane: string
  after: string | null
  /** Such as "After “Read the letter”". */
  words: string
}

/** What a page that changes the workflow brings along, so that its steps can be pulled. */
export interface Pulling {
  /** Every place where the step does not stand already, also inside itself. */
  placesOf(step: PictureStep): readonly PullPlace[]
  /** Why it cannot stand at a place, or null. */
  checkOf(step: PictureStep): (place: string) => string | null
  /** Both by their names, which hold as long as they are there. */
  onDrop(step: string, place: string): void
  /** Somebody else took the step away while it was held. */
  onGone(title: string): void
}

/** The name of the line that stands at a place, for both views. */
export const markOf = (lane: string, after: string | null): string => `${after ?? ''} ${lane}`

/** `waits`: it has not said yet whether it takes the step. A place that refuses has no light, and is only seen while the step is over it. */
export type MarkLook = 'none' | 'waits' | 'free' | 'over' | 'refuses' | 'refused'

/** What stands beside the pointer. */
export interface HeldStep {
  key: string
  title: string
  /** The place that it is over. */
  over: { words: string; problem: string | null } | null
}

interface Held {
  name: string
  step: PictureStep
  places: ReadonlyMap<string, PullPlace>
  check(place: string): string | null
  said: Map<string, string | null>
}

export class PullStore {
  #held: Held | null = null
  #over: string | null = null
  #shown: HeldStep | null = null
  readonly #listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }
  readonly getHeld = (): HeldStep | null => this.#shown

  lookOf(mark: string): MarkLook {
    if (!this.#held?.places.has(mark)) return 'none'
    const said = this.#held.said.get(mark)
    if (said === undefined) return 'waits'
    if (said === null) return mark === this.#over ? 'over' : 'free'
    return mark === this.#over ? 'refused' : 'refuses'
  }

  /** The name of the step that is held. */
  get name(): string | null {
    return this.#held?.name ?? null
  }

  /** A person takes a step, or the workflow has changed while they hold it. */
  hold(name: string, step: PictureStep, pulling: Pulling): void {
    const places = new Map(pulling.placesOf(step).map((place) => [markOf(place.lane, place.after), place]))
    this.#held = { name, step, places, check: pulling.checkOf(step), said: new Map() }
    if (this.#over !== null && !places.has(this.#over)) this.#over = null
    if (this.#over !== null) this.#ask(this.#over)
    this.#tell()
  }

  /** The place under the step, which says at once what it says to it. */
  moveOver(mark: string | null): void {
    const over = mark !== null && this.#held?.places.has(mark) ? mark : null
    if (over === this.#over) return
    this.#over = over
    if (over !== null) this.#ask(over)
    this.#tell()
  }

  /** Asks the places that have not said it yet, in this order, for as long as `mayGoOn`. */
  ask(marks: readonly string[], mayGoOn: () => boolean): void {
    let hasAsked = false
    for (const mark of marks) {
      if (!mayGoOn()) break
      hasAsked = this.#ask(mark) || hasAsked
    }
    if (hasAsked) this.#tell()
  }

  /** Lets go. Gives the step and the place when the place takes it. */
  letGo(): { step: string; place: string } | null {
    const [held, over] = [this.#held, this.#over]
    this.#held = null
    this.#over = null
    this.#tell()
    return held && over !== null && held.said.get(over) === null ? { step: held.name, place: held.places.get(over)!.key } : null
  }

  #ask(mark: string): boolean {
    const held = this.#held
    const place = held?.places.get(mark)
    if (!held || !place || held.said.has(mark)) return false
    held.said.set(mark, held.check(place.key))
    return true
  }

  #tell(): void {
    const held = this.#held
    const over = held && this.#over !== null ? { words: held.places.get(this.#over)!.words, problem: held.said.get(this.#over) ?? null } : null
    const next = held && { key: held.step.key, title: held.step.title, over }
    const last = this.#shown
    if (!next || !last || next.key !== last.key || next.title !== last.title || next.over?.words !== last.over?.words || next.over?.problem !== last.over?.problem) this.#shown = next
    for (const listener of this.#listeners) listener()
  }
}

export interface MarkBox {
  mark: string
  left: number
  right: number
  y: number
}
/** So far from its line, a step is still held over a place. */
const REACH = 72
const distanceTo = ({ left, right, y }: MarkBox, x: number, top: number): number => Math.hypot(Math.max(left - x, 0, x - right), top - y)

/** The marks from the nearest to the farthest. */
export const byDistance = (marks: readonly MarkBox[], x: number, y: number): MarkBox[] =>
  marks.map((box) => ({ box, distance: distanceTo(box, x, y) })).sort((a, b) => a.distance - b.distance).map(({ box }) => box)

/** The part of the window in which the view is seen. */
export interface Seen {
  left: number
  top: number
  right: number
  bottom: number
}
/** Nobody lets a step go at a line that has scrolled out of sight. */
export const inSight = (marks: readonly MarkBox[], { left, top, right, bottom }: Seen): MarkBox[] =>
  marks.filter((box) => box.y >= top && box.y <= bottom && box.right > left && box.left < right)

/** The place that a step at this point is over. */
export function markAt(marks: readonly MarkBox[], x: number, y: number): string | null {
  let nearest: string | null = null
  let least = REACH
  for (const box of marks) {
    const distance = distanceTo(box, x, y)
    if (distance > least) continue
    nearest = box.mark
    least = distance
  }
  return nearest
}

/** So near to an edge, the view begins to scroll. */
const EDGE = 56
const FASTEST = 1_000
/** How fast a view between `from` and `to` scrolls while a step is held at `at`, in pixels a second: the faster, the nearer to the edge, or beyond it. */
export function scrollSpeed(at: number, from: number, to: number): number {
  const edge = Math.min(EDGE, (to - from) / 4)
  if (edge <= 0) return 0
  if (at < from + edge) return -FASTEST * Math.min(1, (from + edge - at) / edge)
  if (at > to - edge) return FASTEST * Math.min(1, (at - to + edge) / edge)
  return 0
}
