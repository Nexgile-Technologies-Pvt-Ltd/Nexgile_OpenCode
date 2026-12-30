/**
 * What a person hears who does not see the Console: the sentence that says what became of something, read out by the screen reader. There is one voice
 * for all pages (`ui/Voice.tsx` has its box), because a sentence that is read out where it stands is often not heard: some browsers say nothing of a box that
 * was hidden or that is new, and the focus that goes somewhere else in the same moment cuts the sentence off. So a sentence waits here until the focus rests.
 */

/** So long the focus has to rest. What the screen reader says of the new place comes first then. */
const REST_MS = 350
/** Nobody waits longer than that for a sentence, not even somebody who goes on and on with the keyboard. While a dialog is open, this time does not run. */
const LONGEST_MS = 2000
/** So long a sentence waits for the next step of a page that is on its way. Over a slow network its code takes more than a moment. */
const LONGEST_HELD_MS = 5000
/** However many steps a page takes, and whatever it goes on to ask. */
const LONGEST_OF_ALL_MS = 15_000
/** After that, whoever goes through the page finds the sentence only in its own place. */
const GONE_MS = 10_000

/** What is read out in one moment. It is one piece, because a screen reader may turn two pieces round that come together. */
export interface Said {
  id: number
  sentences: readonly string[]
}

export interface SayOptions {
  /** Whose sentence it is. A newer one of the same place takes the place of one that was not read out yet. */
  from?: unknown
  /** The page has changed by itself. It is left out when the person hears in the same moment what became of what they did: the page has changed by that. */
  isAside?: boolean
  /** Whether it holds no longer when its moment has come, such as "nothing was done" after the person has pressed again. It is left out then. */
  isOutdated?(): boolean
}

export interface VoiceOptions {
  /** Whether nothing outside of a dialog is read out now. */
  isShut?(): boolean
  now?(): number
  setTimer?(run: () => void, ms: number): unknown
  clearTimer?(timer: never): void
}

interface Waiting extends Required<Pick<SayOptions, 'isAside' | 'isOutdated'>> {
  text: string
  from: unknown
  /** When it was given, or the last step of the page came for which it waits. */
  at: number
  /** When it was given, or the last dialog closed. */
  since: number
}

export class Voice {
  #said: Said | null = null
  #waiting: Waiting[] = []
  #timer: unknown = null
  #last = 0
  readonly #holds = new Set<object>()
  readonly #listeners = new Set<() => void>()
  readonly #options: Required<VoiceOptions>

  constructor(options: VoiceOptions = {}) {
    this.#options = {
      isShut: () => document.querySelector('dialog:modal') !== null,
      now: () => performance.now(),
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (timer) => clearTimeout(timer),
      ...options,
    }
  }

  /** Reads it out as soon as the focus rests, also when the same was said before. An empty text takes back what the same place wanted to say. */
  say(text: string, { from = {}, isAside = false, isOutdated = () => false }: SayOptions = {}): void {
    this.#waiting = this.#waiting.filter((one) => one.from !== from)
    const at = this.#options.now()
    if (text !== '') this.#waiting.push({ text, from, isAside, isOutdated, at, since: at })
    this.#wait()
  }

  /** The focus has gone somewhere. */
  readonly moved = (): void => {
    // A dialog has opened. What stands in the box comes back to the screen reader with the page when it closes, and would be read out again
    if (this.#said && this.#options.isShut()) this.#show(null)
    if (this.#waiting.length > 0) this.#wait()
  }

  /**
   * Something is on its way that takes the focus when it is there, such as a page whose code is being loaded. A sentence waits for it, because it would be cut
   * off. Answers with what says that it is there: from then on the sentence waits as if it had just been said. A page often comes in several steps, its code, a
   * list, and then the one entry of it, and with each step the time begins anew.
   */
  hold(): () => void {
    const hold = {}
    this.#holds.add(hold)
    this.#beginAnew()
    return () => {
      if (this.#holds.delete(hold)) this.#beginAnew()
    }
  }

  #beginAnew(): void {
    if (this.#waiting.length === 0) return
    const at = this.#options.now()
    this.#waiting = this.#waiting.map((one) => ({ ...one, at }))
    this.#wait()
  }

  readonly get = (): Said | null => this.#said

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #wait(): void {
    const { now } = this.#options
    const first = this.#waiting[0]
    const [rest, longest] = this.#holds.size > 0 ? [LONGEST_HELD_MS, LONGEST_HELD_MS] : [REST_MS, LONGEST_MS]
    if (first) this.#in(Math.max(0, Math.min(rest, first.at + longest - now(), first.since + LONGEST_OF_ALL_MS - now())), () => this.#read())
    else if (this.#said) this.#in(GONE_MS, () => this.#show(null))
  }

  #read(): void {
    // a dialog shuts the rest of the page off, and the box of the voice with it
    if (this.#options.isShut()) {
      const at = this.#options.now()
      this.#waiting = this.#waiting.map((one) => ({ ...one, at, since: at }))
      return this.#in(REST_MS, () => this.#read())
    }
    const hold = this.#waiting.filter((one) => !one.isOutdated())
    const own = hold.filter(({ isAside }) => !isAside)
    const all = own.length > 0 ? own : hold
    this.#waiting = []
    this.#show(all.length > 0 ? { id: ++this.#last, sentences: all.map(({ text }) => text) } : null)
    this.#wait()
  }

  #show(said: Said | null): void {
    this.#said = said
    for (const listener of this.#listeners) listener()
  }

  #in(ms: number, run: () => void): void {
    if (this.#timer !== null) this.#options.clearTimer(this.#timer as never)
    this.#timer = this.#options.setTimer(() => {
      this.#timer = null
      run()
    }, ms)
  }
}
