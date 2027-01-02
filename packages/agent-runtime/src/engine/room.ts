/**
 * How much the runs in the memory of this program hold together (#1650). One run may hold a lot (`interpreter/size.ts`), so a few of them can
 * fill the memory. Then the system ends the program for everybody, and does so again after each new start, because all of them come back.
 *
 * With too much in it, the last ones in the line leave the memory between two steps. They go on from their history as soon as there is room, as
 * after a restart: nothing is done twice. The first one always stays, so there is always one that comes to its end.
 */

/** One that holds less never has to leave: that would make no room. */
const SMALL_BYTES = 250_000
/** So much counts of one run at the most. What it does not need any more is counted too, and no run holds more than this (`interpreter/size.ts`). */
const MOST_OF_ONE = 100_000_000
/** Whoever comes in will soon hold more, and is not sent away for it at once. */
const FULL_ENOUGH = 0.8
/** With so much in it, no new run should begin: each one that is at work will hold more, and a thousand small ones take five times of what they keep. */
const ENOUGH_FOR_NEW = 0.3
const LOOK_EVERY_MS = 1_000

/** What works on a run here. */
export interface Guest {
  /** It leaves as soon as nothing of the run is at work. */
  makeRoom(): void
  /** For a while it has done nothing but wait. */
  rests(): boolean
}

/** A run that this program has, whether it is in the memory or waits for room. */
export interface Place {
  /** Its place in the line: when the run began, or behind all others when it was sent away while it only waited. */
  since: number
  bytes: number
  /** `goes`: it was asked to leave, and something of it is still at work. */
  state: 'new' | 'in' | 'goes' | 'waits'
  guest: Guest | null
  comes?: PromiseWithResolvers<void>
}

export class Room {
  private readonly places = new Set<Place>()
  private taken = 0
  private waiting = 0
  private timer: ReturnType<typeof setInterval> | undefined
  private isClosed = false

  /** `mostBytes`: of what the runs keep, written as JSON. In the memory it takes two to three times as much. */
  constructor(
    private readonly mostBytes: number,
    /** Hears how many runs wait for room, whenever there is one more. */
    private readonly onWait: (runs: number) => void = () => {},
  ) {}

  /** Nobody new should come. */
  get isFilled(): boolean {
    return this.waiting > 0 || this.taken > this.mostBytes * ENOUGH_FOR_NEW
  }

  place(since: number): Place {
    return { since, bytes: 0, state: 'new', guest: null }
  }

  /** The run comes in with so much. False: there is no room for it. Let everything of it go, and wait for its turn. */
  enter(place: Place, bytes: number, guest: Guest): boolean {
    if (place.state === 'in') {
      // its turn came
      place.guest = guest
      this.grow(place, bytes - place.bytes)
      return true
    }
    place.bytes = bytes
    const isFull = this.waiting > 0 || this.taken + counts(place) > this.mostBytes * FULL_ENOUGH
    if (bytes > SMALL_BYTES && isFull && [...this.places].some(isLarge)) return false
    this.places.add(place)
    place.guest = guest
    place.state = 'in'
    this.taken += counts(place)
    return true
  }

  /** It holds so much more now. */
  grow(place: Place, bytes: number): void {
    const before = counts(place)
    place.bytes += bytes
    if (place.state !== 'in' && place.state !== 'goes') return
    this.taken += counts(place) - before
    if (this.taken > this.mostBytes) this.arrange()
  }

  /** Nothing of the run is in the memory any more. Resolves when there is room for it. */
  turn(place: Place): Promise<void> {
    this.takeOut(place)
    this.places.add(place)
    place.state = 'waits'
    place.guest = null
    place.comes = Promise.withResolvers()
    this.waiting++
    this.timer ??= setInterval(() => this.arrange(), LOOK_EVERY_MS)
    this.arrange()
    if (this.waiting > 0) this.onWait(this.waiting)
    return place.comes.promise
  }

  /** This program has nothing to do with the run any more. Whoever waits for its turn hears `why`. */
  end(place: Place, why?: Error): void {
    this.takeOut(place)
    if (place.state === 'waits') {
      this.waiting--
      place.comes!.reject(why ?? new Error('The run is over'))
    }
    place.state = 'new'
    this.places.delete(place)
    if (this.waiting > 0) this.arrange()
  }

  /** Nobody comes in or is sent away from here on. */
  close(): void {
    this.isClosed = true
    clearInterval(this.timer)
  }

  private takeOut(place: Place): void {
    if (place.state === 'in' || place.state === 'goes') this.taken -= counts(place)
  }

  /** Who may be in the memory: the first ones in the line, as many as fit. */
  private arrange(): void {
    if (this.isClosed) return
    const large: Array<{ place: Place; rests: boolean }> = []
    let sum = 0
    for (const place of this.places) {
      if (place.state === 'goes') continue
      if (isLarge(place)) large.push({ place, rests: place.guest?.rests() ?? false })
      else sum += place.bytes
    }
    // one that only waits, for a person or for a system that is away, is the first to go
    large.sort((a, b) => Number(a.rests) - Number(b.rests) || a.place.since - b.place.since)
    for (const [index, { place, rests }] of large.entries()) {
      const isWaiting = place.state === 'waits'
      const fits = index === 0 || sum + counts(place) <= this.mostBytes * (isWaiting ? FULL_ENOUGH : 1)
      if (fits) sum += counts(place)
      if (fits && isWaiting) this.letIn(place)
      if (!fits && !isWaiting && place.guest) {
        place.state = 'goes'
        if (rests) place.since = Math.max(...large.map(({ place: { since } }) => since)) + 1
        place.guest.makeRoom()
      }
    }
    if (this.waiting === 0) this.timer = void clearInterval(this.timer)
  }

  /** Only when those who have to make room for it are gone. */
  private letIn(place: Place): void {
    const isEmpty = ![...this.places].some((other) => isLarge(other) && other.state !== 'waits')
    if (!isEmpty && this.taken + counts(place) > this.mostBytes) return
    place.state = 'in'
    this.waiting--
    this.taken += counts(place)
    place.comes!.resolve()
  }
}

const counts = ({ bytes }: Place): number => Math.min(bytes, MOST_OF_ONE)
const isLarge = ({ bytes }: Place): boolean => bytes > SMALL_BYTES
