/**
 * EAS-3: going through a list one after the other, without going back to it: what was sent by customers, and whatever else has a list and a page
 * for each thing in it. The list says what stands around the thing that is open (`WalkSource.around`); this keeps the place in it, reads the next
 * ones beforehand, and goes on.
 *
 * - The next thing is there before the page leaves the one that is open: when it cannot be read, the person stays where they are.
 * - Presses that come faster than the answers are counted, and none is lost: ten presses lead to the tenth.
 * - A thing that is gone meanwhile, or closed to this person, is passed over.
 * - The thing that is open can leave the list, because it was sorted or closed: it keeps its place, and Next and Previous are still right.
 */

export interface WalkRef {
  id: string
  key: string
  title: string
}

/** What stands around a thing, the nearest first. `ahead` of them stand before its place, also when it is not in the list (any more). */
export interface WalkAround {
  total: number
  ahead: number
  isIn: boolean
  previous: readonly WalkRef[]
  next: readonly WalkRef[]
}

export type Way = 'before' | 'after'

export interface WalkSource<Thing> {
  around(key: string): Promise<WalkAround>
  /** Null: it is not there any more, or this person may not open it. */
  read(ref: WalkRef): Promise<Thing | null>
  /** The address becomes that of this thing. */
  open(key: string): void
}

export interface WalkState {
  key: string
  /** Null until the list has answered. */
  place: WalkAround | null
  /** Which way the page goes, while what comes is still being read. */
  going: Way | null
  /** What could not be read: the thing that way, or the list itself. */
  failed: Way | 'list' | null
  /** A decision took the last thing out of the list: there is nothing to go on to. */
  isDone: boolean
}

/** So many are read before they are asked for, on the way that people go mostly and on the other. */
const BEFOREHAND: Readonly<Record<Way, number>> = { after: 2, before: 1 }
/** What was read longer ago is read again before it is shown. */
const FRESH_MS = 60_000
/** So many things that were read are kept. */
const KEPT = 40

const refsOf = (place: WalkAround, way: Way) => (way === 'after' ? place.next : place.previous)
/** How many there are that way, of which only the nearest are known. */
export const countOf = (place: WalkAround, way: Way): number => (way === 'before' ? place.ahead : place.total - place.ahead - (place.isIn ? 1 : 0))

/** The place after `steps` that way. `current`: what was open; when its title is not known yet, nothing is said about what lies behind it. */
export function movedOn(place: WalkAround, way: Way, steps: number, current: WalkRef | null): WalkAround {
  const passed = refsOf(place, way).slice(0, steps - 1).toReversed()
  const isKnown = !place.isIn || current !== null
  const behind = isKnown ? [...passed, ...(place.isIn && current ? [current] : []), ...refsOf(place, way === 'after' ? 'before' : 'after')] : passed
  const beyond = refsOf(place, way).slice(steps)
  return {
    total: place.total,
    isIn: true,
    ahead: way === 'after' ? place.ahead + (place.isIn ? 1 : 0) + steps - 1 : place.ahead - steps,
    ...(way === 'after' ? { previous: behind, next: beyond } : { previous: beyond, next: behind }),
  }
}

/** The place without one that is not there any more. */
export function without(place: WalkAround, key: string): WalkAround {
  const isGone = (ref: WalkRef) => ref.key === key
  const isBefore = place.previous.some(isGone)
  if (!isBefore && !place.next.some(isGone)) return place
  return { ...place, total: Math.max(0, place.total - 1), ahead: isBefore ? place.ahead - 1 : place.ahead, previous: place.previous.filter((ref) => !isGone(ref)), next: place.next.filter((ref) => !isGone(ref)) }
}

interface Read<Thing> {
  since: number
  answer: Promise<Thing | null>
  thing?: Thing | null
}

export class Walk<Thing> {
  private state: WalkState
  private readonly listeners = new Set<() => void>()
  private readonly things = new Map<string, Read<Thing>>()
  /** Presses that were not done yet; below zero they go back. */
  private steps = 0
  private isRunning = false
  private isOver = false
  private round = 0
  private current: WalkRef | null = null
  /** Where the walk led and the page has not said yet that it is there. */
  private led: string[] = []

  constructor(private readonly source: WalkSource<Thing>, key: string, private readonly now: () => number = Date.now) {
    this.state = { key, place: null, going: null, failed: null, isDone: false }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  snapshot = (): WalkState => this.state
  private set(next: Partial<WalkState>): void {
    this.state = { ...this.state, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  /** The page shows this one: it was opened by its address, or the walk led there itself. */
  stand(key: string): void {
    this.isOver = false
    const at = this.led.indexOf(key)
    if (key !== this.state.key && at >= 0) {
      // The page is behind: it shows a step of a moment ago, and what was pressed since then counts
      this.led = this.led.slice(at + 1)
      return
    }
    this.led = []
    if (key !== this.state.key) {
      this.steps = 0
      this.current = null
      this.set({ key, place: null, going: null, failed: null, isDone: false })
    }
    if (this.state.place === null) void this.look()
  }
  stop(): void {
    this.isOver = true
    this.steps = 0
    this.led = []
  }

  /** The thing that is open as it is now: its title is what Previous says after the next step. */
  knows(ref: WalkRef, thing: Thing): void {
    if (ref.key === this.state.key) this.current = ref
    this.keep(ref.key, { since: this.now(), answer: Promise.resolve(thing), thing })
  }
  /** What was read of it beforehand, to be shown at once. */
  take(key: string): Thing | null {
    return this.things.get(key)?.thing ?? null
  }

  /** The list again: something in it changed, or what is open. Whoever waits for an answer that another question has made old gets that one's. */
  look = (): Promise<boolean> => (this.looking = this.ask())
  private looking: Promise<boolean> = Promise.resolve(false)
  private async ask(): Promise<boolean> {
    const [mine, { key }] = [++this.round, this.state]
    const isOld = () => this.isOver || mine !== this.round || key !== this.state.key
    try {
      const place = await this.source.around(key)
      if (isOld()) return this.isOver ? false : this.looking
      const { failed, isDone } = this.state
      this.set({ place, failed: failed === 'list' ? null : failed, isDone: isDone && !place.isIn && countOf(place, 'after') === 0 })
      this.readOn()
      return true
    } catch {
      if (isOld()) return this.isOver ? false : this.looking
      if (this.state.place === null) this.set({ failed: 'list' })
      return false
    }
  }

  press(way: Way): void {
    this.steps += way === 'after' ? 1 : -1
    this.set({ failed: null })
    void this.go()
  }

  /**
   * What is open was sorted or closed here. Out of the list it makes room for the next one; `always`: also when it is still in it. Answers whether
   * the page went on.
   */
  async decided(always = false): Promise<boolean> {
    const { key } = this.state
    await this.look()
    const { place } = this.state
    if (this.isOver || key !== this.state.key || !place || (place.isIn && !always)) return false
    if (countOf(place, 'after') > 0) {
      this.press('after')
      return true
    }
    this.set({ isDone: true })
    return false
  }

  private async go(): Promise<void> {
    if (this.isRunning) return
    this.isRunning = true
    try {
      while (this.steps !== 0 && !this.isOver) {
        const way: Way = this.steps > 0 ? 'after' : 'before'
        const { place, key } = this.state
        const refs = place ? refsOf(place, way) : []
        const step = Math.min(Math.abs(this.steps), refs.length)
        if (!place || (step === 0 && countOf(place, way) > 0)) {
          this.set({ going: way })
          const isRead = await this.look()
          const now = this.state.place
          if (!isRead) this.end(now ? way : this.state.failed)
          else if (now && refsOf(now, way).length === 0) this.end(countOf(now, way) > 0 ? way : null)
          continue
        }
        if (step === 0) {
          this.steps = 0
          continue
        }
        const ref = refs[step - 1]!
        let thing = this.fresh(ref.key)
        if (thing === undefined) {
          this.set({ going: way })
          try {
            thing = await this.read(ref)
          } catch {
            // another way was pressed meanwhile, or another thing was opened: then this one is not missed
            if (key === this.state.key && Math.sign(this.steps) === (way === 'after' ? 1 : -1)) this.end(way)
            continue
          }
          // more was pressed while it came
          if (key !== this.state.key || Math.min(Math.abs(this.steps), refs.length) !== step || (this.steps > 0 ? 'after' : 'before') !== way) {
            if (thing === null && this.state.place) this.set({ place: without(this.state.place, ref.key) })
            continue
          }
        }
        if (thing === null) {
          this.set({ place: without(this.state.place!, ref.key) })
          continue
        }
        this.steps -= way === 'after' ? step : -step
        const next = movedOn(this.state.place!, way, step, this.current)
        this.current = ref
        this.round++
        this.set({ key: ref.key, place: next, isDone: false, ...(this.steps === 0 ? { going: null } : {}) })
        this.led.push(ref.key)
        this.source.open(ref.key)
        void this.look()
      }
    } finally {
      this.isRunning = false
      if (this.state.going !== null) this.set({ going: null })
    }
  }
  private end(failed: WalkState['failed']): void {
    this.steps = 0
    this.set({ failed })
  }

  private readOn(): void {
    const { place } = this.state
    if (!place) return
    // what fails now is read when it is asked for
    for (const way of ['after', 'before'] as const) for (const ref of refsOf(place, way).slice(0, BEFOREHAND[way])) if (this.fresh(ref.key) === undefined) this.read(ref).then((thing) => this.found(ref, thing), () => {})
  }
  private found(ref: WalkRef, thing: Thing | null): void {
    if (thing !== null || this.isOver || !this.state.place || this.isRunning) return
    this.set({ place: without(this.state.place, ref.key) })
    this.readOn()
  }

  /** Undefined: it was not read, or too long ago. */
  private fresh(key: string): Thing | null | undefined {
    const read = this.things.get(key)
    return read && this.now() - read.since < FRESH_MS ? read.thing : undefined
  }
  private read(ref: WalkRef): Promise<Thing | null> {
    const known = this.things.get(ref.key)
    if (known && known.thing === undefined) return known.answer
    const read: Read<Thing> = { since: this.now(), answer: this.source.read(ref) }
    read.answer.then(
      (thing) => { read.thing = thing },
      () => { if (this.things.get(ref.key) === read) this.things.delete(ref.key) },
    )
    this.keep(ref.key, read)
    return read.answer
  }
  private keep(key: string, read: Read<Thing>): void {
    this.things.delete(key)
    this.things.set(key, read)
    if (this.things.size > KEPT) this.things.delete(this.things.keys().next().value!)
  }
}
