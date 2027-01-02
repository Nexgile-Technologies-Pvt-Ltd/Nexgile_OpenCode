/**
 * Walks a tour. It looks at the page whenever something changes there: a step waits until its page has read what it shows, a step whose place is not there is left
 * out, and when the person does what a step says and comes to the page of the next one, the tour goes on by itself.
 *
 * What a person has seen is kept by the app with the person, so a tour is offered once, in one browser. Only the tour that is under way is remembered in this window,
 * so that it goes on after the page was loaded again.
 */
import { focusOn, hasDialog, hasWords, seen } from './place.ts'
import { addressOf, type Parts, partsOf, type Tour, type TourPlace, type TourStep } from './tour.ts'

export interface TourLeft {
  /** The step at which the person is. Null: the tour was offered, or it is over. */
  step: string | null
  /** The page on which it stands, without its query. */
  address: string | null
  /** No tour comes by itself any more. */
  quiet?: boolean
}
export interface ToursSeen {
  tours: ReadonlyArray<{ tour: string; step: string | null; address: string | null }>
  quiet: boolean
}

/** What the guide has to know of the app. */
export interface TourWorld<Words extends string, Need extends string> {
  tours: readonly Tour<Words, Need>[]
  /** Who is signed in: another person in the same window begins anew. */
  person: string
  /** The address of the page with its query, without a slash at its beginning. */
  here(): string
  go(address: string): void
  /** Tells of each change of the address. */
  onMove(tell: () => void): () => void
  /** What the first parts of every address are here, such as the organisation. */
  parts: Parts
  may(need: Need): boolean
  read(): Promise<ToursSeen>
  keep(tour: string, left: TourLeft): Promise<void>
  /** The page asks before it is left, because something is not saved yet: no tour is offered now. */
  hasUnsaved(): boolean
}

export type TourView<Words extends string> =
  | { kind: 'none' }
  | { kind: 'offer'; tour: Tour<Words>; count: number }
  | {
      kind: 'step'
      tour: Tour<Words>
      step: string
      /** From 1, of those that are not left out. */
      number: number
      count: number
      /** Null: the page is still being read. */
      says: Words | null
      /** It takes so long that the page may never show it. */
      isStuck: boolean
      /** The next page can be opened, or the place leads to it. */
      hasNext: boolean
      isFirst: boolean
      isLast: boolean
    }
  /** The person is on a page that is not on the way. */
  | { kind: 'away'; tour: Tour<Words>; number: number; count: number }

interface UnderWay {
  tour: string
  step: string
  /** The page of each step that the person has seen. */
  trail: Record<string, string>
}

const UNDER_WAY = 'nexgile-tour'
const OFFERED = 'nexgile-tours-offered'
const CHANNEL = 'nexgile-tours'
/** The page is looked at so often at most while it changes. */
const LOOK_MS = 60
const STUCK_MS = 10_000
/** In a window of another width the parts of a page are drawn anew one after the other: so long the place is looked after. */
const SETTLE_MS = 500
/** The mark around a place is so far from it, with its width. */
const LINE = 8
/** What the card needs of the height of a narrow window. */
const CARD = 260

const kept = <T>(key: string, person: string): T | null => {
  try {
    const { of, value } = JSON.parse(sessionStorage.getItem(key) ?? '{}') as { of?: string; value?: T }
    return of === person ? (value ?? null) : null
  } catch {
    return null
  }
}
const keepHere = (key: string, person: string, value: unknown): void => {
  try {
    if (value === null) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, JSON.stringify({ of: person, value }))
  } catch {
    // a browser that keeps nothing: the tour ends when the page is loaded again
  }
}

const NONE = { kind: 'none' } as const

export class Guide<Words extends string, Need extends string> {
  readonly #world: TourWorld<Words, Need>
  #view: TourView<Words> = NONE
  /** A dialog is open: the card waits behind it. */
  #isCovered = false
  #known: ToursSeen = { tours: [], quiet: false }
  /** Not yet, or it could not be read: then no tour comes by itself. */
  #hasRead = false
  readonly #whose: string
  #running: UnderWay | null
  #offered: string | null = null
  /** Those whose place was not there when their page was looked at. */
  #left = new Set<string>()
  /** Which way the person goes, when a step is left out. */
  #isBack = false
  /** The step to which a press goes on another page. */
  #aim: string | null = null
  /** The person came to the step by a button of the card, and not by themselves. */
  #isPressed = false
  #place: HTMLElement | null = null
  /** The tour ends with the step that is shown (`TourPlace`). */
  #isEnd = false
  /** From Help or by the offer: the focus goes to the card. */
  isAsked = false
  /** A page is being read for a step. */
  #waiting: ReturnType<typeof setTimeout> | undefined
  #isStuck = false
  /** The page on which a tour ended: no other one is offered there right away. */
  #endedAt: string | null = null
  #changes = 0
  #sending: Promise<void> = Promise.resolve()
  readonly #listeners = new Set<() => void>()
  readonly #ends: Array<() => void> = []
  #timer: ReturnType<typeof setTimeout> | undefined
  /** Of the window, when the place was brought into it. */
  #width = 0
  /** Runs while the page may still move after that. */
  #settling: ReturnType<typeof setTimeout> | undefined
  /** Where the place stood then. Null: the person has done something on the page since, so they look where they want to. */
  #stood: Stand | null = null
  /** Tells when what the place stands in gets another size: what comes late above the place moves it, and only some browsers scroll along. */
  #sizes: ResizeObserver | null = null
  #channel: BroadcastChannel | null = null

  constructor(world: TourWorld<Words, Need>) {
    this.#world = world
    // in another organisation or area it is not under way
    this.#whose = [world.person, ...Object.values(world.parts)].join(' ')
    this.#running = kept<UnderWay>(UNDER_WAY, this.#whose)
    if (this.#running && !this.#tourOf(this.#running.tour)?.steps.some(({ id }) => id === this.#running!.step)) this.#running = null
  }

  readonly subscribe = (tell: () => void): (() => void) => {
    this.#listeners.add(tell)
    return () => void this.#listeners.delete(tell)
  }
  readonly get = (): TourView<Words> => (this.#isCovered ? NONE : this.#view)
  /** Another number whenever something changed, also what `offers` says. */
  readonly changed = (): number => this.#changes
  /** The place of the step on the page. */
  readonly at = (): HTMLElement | null => this.#place

  /** Looks at the page from now on, until the end of it is called. */
  start(): () => void {
    let isOver = false
    // an answer that comes after the end changes nothing: another guide looks at the page by now
    const look = (): void => {
      if (!isOver) this.#timer ??= setTimeout(this.#look, LOOK_MS)
    }
    const changes = new MutationObserver(look)
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'role', 'hidden', 'class', 'style', 'data-ready'] })
    window.addEventListener('resize', look)
    const press = (): void => void (this.#stood = null)
    for (const kind of ['pointerdown', 'keydown'] as const) window.addEventListener(kind, press, true)
    if (typeof ResizeObserver !== 'undefined') this.#sizes = new ResizeObserver(look)
    try {
      this.#channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)
    } catch {
      // a browser in which a company allows no site data: each window offers for itself
    }
    if (this.#channel) {
      // another window of the same person: what was offered there is not offered here
      this.#channel.onmessage = ({ data }: MessageEvent<{ person: string; tour: string; left: TourLeft }>) => {
        if (data.person !== this.#world.person) return
        this.#note(data.tour, data.left)
        if (this.#offered === data.tour || data.left.quiet) this.#offered = null
        this.#tell()
        look()
      }
    }
    this.#ends.push(() => changes.disconnect(), () => window.removeEventListener('resize', look), this.#world.onMove(look), () => this.#channel?.close(), () => this.#sizes?.disconnect())
    this.#ends.push(() => { for (const kind of ['pointerdown', 'keydown'] as const) window.removeEventListener(kind, press, true) })
    this.#world.read().then((known) => {
      // what was pressed while the answer was on its way counts
      const mine = this.#known
      this.#known = { ...known, quiet: known.quiet || mine.quiet }
      for (const { tour, ...left } of mine.tours) this.#note(tour, left)
      this.#hasRead = true
      this.#tell()
      look()
    }, () => {})
    look()
    return () => {
      isOver = true
      clearTimeout(this.#timer)
      this.#timer = undefined
      clearTimeout(this.#settling)
      this.#settling = undefined
      this.#waits(false)
      this.#point(null)
      for (const end of this.#ends.splice(0)) end()
    }
  }

  /** Those that the person can take from here, and the number of the step at which each one would go on. */
  offers(): Array<{ tour: Tour<Words, Need>; at: number | null }> {
    return this.#world.tours.flatMap((tour) => {
      const from = this.#mayTake(tour) ? this.#beginOf(tour) : null
      return from ? [{ tour, at: from.at > 0 ? from.at + 1 : null }] : []
    })
  }

  /** From Help or from the offer. It goes on where the person left it, when that page can be found. */
  take(id: string): void {
    const tour = this.#tourOf(id)
    const from = tour && this.#beginOf(tour)
    if (!from) return
    this.#left = new Set()
    this.#offered = null
    this.#isBack = false
    this.isAsked = true
    this.#running = { tour: id, step: from.step.id, trail: from.trail }
    this.#reach(from.step)
  }

  /** The step at which the person left the tour, or the last one before it whose page can be found: the page of a step can be one that nobody knows here, such as that of a project. */
  #beginOf(tour: Tour<Words, Need>): { step: TourStep<Words, Need>; at: number; trail: Record<string, string> } | null {
    const steps = this.#stepsOf(tour)
    const before = this.#known.tours.find((one) => one.tour === tour.id)
    const last = Math.max(0, steps.findIndex(({ id }) => id === before?.step))
    const page = tour.pages[steps[last]!.on]!
    const [path] = page.address.split('?')
    const parts = before?.address ? partsOf(path!, before.address) : null
    const address = parts && this.#isOurs(parts) && addressOf(page.address, { ...page.usual, ...parts, ...this.#world.parts })
    const trail: Record<string, string> = last > 0 && address ? { [steps[last]!.id]: address } : {}
    const at = steps.findLastIndex((step, i) => i <= last && this.#pageOf(tour, step, trail) !== null)
    return at < 0 ? null : { step: steps[at]!, at, trail }
  }

  next(): void {
    const step = this.#step()
    if (!step) return
    this.#isBack = false
    const next = this.#isEnd ? null : this.#beside(1)
    if (!next) return this.finish()
    // Where the person was already, the way back there is no second press: that would open the same window again. A window that it opens gives the focus back to the place
    if (step.leads && this.#place && this.#running!.trail[next.id] === undefined) focusOn(this.#place).click()
    else this.#reach(next)
  }

  back(): void {
    const steps = this.#steps()
    const at = steps.findIndex(({ id }) => id === this.#running?.step)
    const to = steps.slice(0, Math.max(0, at)).reverse().find((step) => !this.#left.has(step.id) && this.#pageOf(this.#tour()!, step, this.#running!.trail) !== null)
    if (!to) return
    this.#isBack = true
    this.#reach(to)
  }

  /** From a page that is not on the way. */
  goOn(): void {
    const step = this.#step()
    if (step) this.#reach(step)
  }

  /** The person closes it. It goes on from Help. */
  close(): void {
    this.#offered = null
    this.#end()
  }

  /** The person has seen it all, or wants none to come by itself any more. */
  finish(quiet = false): void {
    const id = this.#offered ?? this.#running?.tour
    if (id !== undefined) this.#keep(id, { step: null, address: null, ...(quiet && { quiet }) })
    this.#offered = null
    this.#end()
  }

  #end(): void {
    this.#running = null
    this.#endedAt = this.#world.here()
    this.#waits(false)
    keepHere(UNDER_WAY, this.#whose, null)
    this.#point(null)
    this.#view = NONE
    this.#tell()
  }

  #tourOf(id: string): Tour<Words, Need> | null {
    return this.#world.tours.find((tour) => tour.id === id && this.#mayTake(tour)) ?? null
  }
  #tour(): Tour<Words, Need> | null {
    return this.#running && this.#tourOf(this.#running.tour)
  }
  #mayTake(tour: Tour<Words, Need>): boolean {
    return (tour.needs === undefined || this.#world.may(tour.needs)) && this.#stepsOf(tour).length > 0
  }
  /** Without those for which the person has no right. */
  #stepsOf(tour: Tour<Words, Need>): TourStep<Words, Need>[] {
    return tour.steps.filter(({ needs }) => needs === undefined || this.#world.may(needs))
  }
  #steps(): TourStep<Words, Need>[] {
    const tour = this.#tour()
    return tour ? this.#stepsOf(tour) : []
  }
  #step(): TourStep<Words, Need> | null {
    return this.#steps().find(({ id }) => id === this.#running?.step) ?? null
  }
  /** The next one that is not left out, or the one before. */
  #beside(way: 1 | -1): TourStep<Words, Need> | null {
    const steps = way === 1 ? this.#steps() : this.#steps().reverse()
    return steps.slice(steps.findIndex(({ id }) => id === this.#running?.step) + 1).find(({ id }) => !this.#left.has(id)) ?? null
  }

  /** Whether an address is that of the page of a step, in this organisation or area. */
  #isPageOf(tour: Tour<Words, Need>, step: TourStep<Words, Need>, address: string): boolean {
    const parts = partsOf(tour.pages[step.on]!.address, address)
    return parts !== null && this.#isOurs(parts)
  }
  #isOurs(parts: Parts): boolean {
    return Object.entries(this.#world.parts).every(([name, value]) => parts[name] === undefined || parts[name] === value)
  }
  /** Where a step stands: where it was seen, or as far as its address can be told from the pages that the person has seen. */
  #pageOf(tour: Tour<Words, Need>, step: TourStep<Words, Need>, trail: Readonly<Record<string, string>>): string | null {
    if (trail[step.id] !== undefined) return trail[step.id]!
    const parts: Record<string, string> = {}
    for (const { address } of Object.values(tour.pages)) for (const one of [...Object.values(trail), this.#world.here()]) Object.assign(parts, partsOf(address, one))
    // what is behind the star is no page of its own
    delete parts['*']
    const page = tour.pages[step.on]!
    return addressOf(page.address, { ...page.usual, ...parts, ...this.#world.parts })
  }

  /** Without the pages of another project than the one that is open now, or whatever else the parts of an address name. */
  #trailWith(tour: Tour<Words, Need>, here: string): Record<string, string> {
    const those = tour.steps.map(({ id, on }) => [id, tour.pages[on]!.address] as const)
    const now: Parts = Object.assign({}, ...those.map(([, pattern]) => partsOf(pattern, here)))
    return Object.fromEntries(those.flatMap(([id, pattern]) => {
      const address = this.#running!.trail[id]
      const parts = address === undefined ? null : partsOf(pattern, address)
      return parts && Object.entries(parts).every(([name, value]) => name === '*' || (now[name] ?? value) === value) ? [[id, address!]] : []
    }))
  }

  /**
   * Which steps have their page in front of the person, read to its end, and which have none, although this is its address: one address can be another page for another
   * person, such as the choice among agents for somebody who has only one.
   */
  #lookAt(tour: Tour<Words, Need>, steps: readonly TourStep<Words, Need>[], here: string): [isThere: (step: TourStep<Words, Need>) => boolean, isAway: (step: TourStep<Words, Need>) => boolean] {
    const there = new Set(Object.entries(tour.pages).filter(([, { ready }]) => seen(ready) !== null).map(([name]) => name))
    const isThere = (step: TourStep<Words, Need>): boolean => there.has(step.on) && this.#isPageOf(tour, step, here)
    const isAnother = steps.some(isThere)
    return [isThere, (step) => isAnother && !isThere(step) && !tour.pages[step.on]!.address.endsWith('/*') && this.#isPageOf(tour, step, here)]
  }

  /** Goes to a step. False: its page is not known yet. */
  #reach(step: TourStep<Words, Need>): boolean {
    const [tour, here] = [this.#tour()!, this.#world.here()]
    const address = this.#pageOf(tour, step, this.#running!.trail)
    const [isThere] = this.#lookAt(tour, this.#steps(), here)
    // where the address ends with a star, another page of the tour can stand behind it
    if (this.#isPageOf(tour, step, here) && (address === here || isThere(step) || !this.#steps().some(isThere))) {
      this.#isPressed = true
      this.#stand(step)
      this.#look()
      return true
    }
    if (address === null) return false
    this.#isPressed = true
    // a page with something unsaved asks first, and the person may stay
    this.#aim = step.id
    this.#world.go(address)
    return true
  }

  #stand(step: TourStep<Words, Need>): void {
    this.#aim = null
    this.#running = { ...this.#running!, step: step.id }
  }

  readonly #look = (): void => {
    clearTimeout(this.#timer)
    this.#timer = undefined
    const isCovered = hasDialog()
    if (isCovered !== this.#isCovered) {
      this.#isCovered = isCovered
      this.#tell()
    }
    if (isCovered) return
    if (this.#running) this.#walk()
    else this.#offer()
  }

  #walk(): void {
    const [tour, here] = [this.#tour(), this.#world.here()]
    const steps = this.#steps()
    // the right for it is gone, or the part was switched off
    if (!tour || !this.#step()) return this.#end()
    const isHere = (step: TourStep<Words, Need>): boolean => !this.#left.has(step.id) && this.#isPageOf(tour, step, here)
    const aimed = steps.find(({ id }) => id === this.#aim)
    if (aimed && isHere(aimed)) this.#stand(aimed)
    let at = steps.indexOf(this.#step()!)
    if (!this.#isPageOf(tour, steps[at]!, here)) {
      const to = steps.slice(at + 1).find(isHere) ?? steps.slice(0, at).reverse().find(isHere)
      if (!to) {
        this.#point(null)
        const count = steps.filter(({ id }) => !this.#left.has(id)).length
        return this.#show({ kind: 'away', tour, number: steps.slice(0, at + 1).filter(({ id }) => !this.#left.has(id)).length, count })
      }
      this.#isBack = steps.indexOf(to) < at
      this.#isPressed = false
      this.#stand(to)
      at = steps.indexOf(to)
    }
    const [isThere, isAway] = this.#lookAt(tour, steps, here)
    if (!isThere(steps[at]!)) {
      const to = steps.slice(0, at).reverse().find((one) => isHere(one) && isThere(one)) ?? steps.slice(at + 1).find((one) => isHere(one) && isThere(one))
      if (to) {
        for (const one of steps.slice(0, steps.indexOf(to))) if (isAway(one)) this.#left.add(one.id)
        this.#isBack = steps.indexOf(to) < at
        this.#stand(to)
        at = steps.indexOf(to)
      }
    }
    const step = steps[at]!
    const isReady = seen(tour.pages[step.on]!.ready) !== null
    this.#waits(!isReady)
    // without the rest of the query, in which a search of the person can stand
    const { address: pattern } = tour.pages[step.on]!
    const address = addressOf(pattern, partsOf(pattern, here)!)!
    // what stood there is gone, because the person did something on this page: the sentence stays
    const wasShown = this.#view.kind === 'step' && this.#view.tour === tour && this.#view.step === step.id && this.#view.says !== null && this.#running!.trail[step.id] === address
    if (isReady) {
      for (const one of steps) {
        if (one.on !== step.on) continue
        if (this.#find(one.places) || (one === step && wasShown)) this.#left.delete(one.id)
        else this.#left.add(one.id)
      }
    }
    const found = isReady ? this.#find(step.places) : null
    this.#isEnd = found?.isEnd === true
    if (this.#left.has(step.id)) {
      const to = (this.#isBack ? this.#beside(-1) : null) ?? this.#beside(1)
      if (!to) return this.finish()
      // nobody is taken to another page who came to this one by themselves
      if (this.#isPageOf(tour, to, here) || !this.#isPressed) {
        this.#stand(to)
        this.#look()
      } else if (!this.#reach(to)) this.finish()
      return
    }
    const wasAt = this.#place
    this.#point(found?.place ?? null)
    if (isReady && this.#running!.trail[step.id] !== address) this.#running = { ...this.#running!, trail: { ...this.#trailWith(tour, here), [step.id]: address } }
    keepHere(UNDER_WAY, this.#whose, this.#running)
    const those = steps.filter(({ id }) => !this.#left.has(id))
    const next = this.#isEnd ? null : this.#beside(1)
    const says = found?.says ?? (this.#view.kind === 'step' && wasShown ? this.#view.says : null)
    const number = those.indexOf(step) + 1
    this.#show({
      kind: 'step', tour, step: step.id, number, count: this.#isEnd ? number : those.length, says, isStuck: this.#isStuck, isFirst: this.#beside(-1) === null, isLast: next === null,
      hasNext: next === null || (step.leads === true && found !== null) || this.#pageOf(tour, next, this.#running!.trail) !== null,
    })
    // in a window of another width everything stands somewhere else, and goes on moving for a moment
    const isTurned = this.#width !== window.innerWidth
    if (found && ((!wasShown && wasAt !== found.place) || isTurned || this.#settling !== undefined || (this.#stood && isMoved(this.#stood, standOf(found.place))))) {
      if (isTurned) {
        clearTimeout(this.#settling)
        this.#settling = setTimeout(() => {
          this.#look()
          this.#settling = undefined
        }, SETTLE_MS)
      }
      this.#width = window.innerWidth
      bring(found.place)
      this.#stood = standOf(found.place)
    }
    if (found && !wasShown) {
      this.#keep(tour.id, { step: step.id, address: address.split('?')[0]! })
    }
  }

  #offer(): void {
    const here = this.#world.here()
    if (this.#offered !== null) {
      const tour = this.#tourOf(this.#offered)
      if (tour && this.#isPageOf(tour, tour.steps[0]!, here)) return this.#show(this.#world.hasUnsaved() ? NONE : this.#offerOf(tour))
      this.#offered = null
    }
    this.#show(NONE)
    if (this.#endedAt !== here) this.#endedAt = null
    if (!this.#hasRead || this.#known.quiet || this.#endedAt !== null || this.#world.hasUnsaved() || hasWords()) return
    const before = kept<string[]>(OFFERED, this.#world.person) ?? []
    const tour = this.#world.tours.find((one) => {
      if (!this.#mayTake(one) || before.includes(one.id) || this.#known.tours.some(({ tour }) => tour === one.id) || !this.#isPageOf(one, one.steps[0]!, here)) return false
      // a tour that has nothing to show here yet is offered when there is something
      const [first] = this.#stepsOf(one).filter((step) => this.#isPageOf(one, step, here) && seen(one.pages[step.on]!.ready) !== null).flatMap(({ places }) => this.#find(places) ?? [])
      return first !== undefined && !first.isEnd
    })
    if (!tour) return
    this.#offered = tour.id
    // also when the app cannot keep it, it does not come a second time in this window
    keepHere(OFFERED, this.#world.person, [...before, tour.id])
    this.#keep(tour.id, { step: null, address: null })
    this.#show(this.#offerOf(tour))
  }
  #offerOf(tour: Tour<Words, Need>): TourView<Words> {
    const steps = this.#stepsOf(tour)
    const [isThere, isAway] = this.#lookAt(tour, steps, this.#world.here())
    // what is not on this page is no step
    return { kind: 'offer', tour, count: steps.filter((step) => (isThere(step) ? this.#find(step.places) !== null : !isAway(step))).length }
  }

  #find(places: readonly TourPlace<Words>[]): { place: HTMLElement; says: Words; isEnd?: true } | null {
    for (const { at, ...one } of places) {
      const place = seen(at)
      if (place) return { place, ...one }
    }
    return null
  }

  /** Whether a page is being read for the step, so that a person hears when it takes too long. */
  #waits(isWaiting: boolean): void {
    if (!isWaiting) {
      clearTimeout(this.#waiting)
      this.#waiting = undefined
      this.#isStuck = false
    } else {
      this.#waiting ??= setTimeout(() => {
        this.#isStuck = true
        this.#look()
      }, STUCK_MS)
    }
  }

  /** The mark around the place is an attribute of it, so it moves with it and covers nothing. */
  #point(place: HTMLElement | null): void {
    if (place === this.#place) return void place?.setAttribute('data-tour-place', '')
    this.#place?.removeAttribute('data-tour-place')
    place?.setAttribute('data-tour-place', '')
    this.#place = place
    this.#sizes?.disconnect()
    for (const one of place ? around(place) : []) this.#sizes?.observe(one)
    this.#tell()
  }

  #note(tour: string, { step, address, quiet = false }: TourLeft): void {
    const { tours, quiet: was } = this.#known
    this.#known = { tours: [...tours.filter((one) => one.tour !== tour), { tour, step, address }], quiet: was || quiet }
  }

  #keep(tour: string, left: TourLeft): void {
    this.#note(tour, left)
    this.#channel?.postMessage({ person: this.#world.person, tour, left })
    // one after the other, so that the last one stays. What cannot be kept is not said: the tour goes on without it
    this.#sending = this.#sending.then(() => this.#world.keep(tour, left)).catch(() => {})
  }

  #show(view: TourView<Words>): void {
    if (JSON.stringify(view) === JSON.stringify(this.#view)) return
    this.#view = view
    this.#tell()
  }
  #tell(): void {
    this.#changes += 1
    for (const tell of [...this.#listeners]) tell()
  }
}

/** What the place stands in, from the inside to the outside. */
function* around(place: HTMLElement): Generator<HTMLElement> {
  for (let one = place.parentElement; one; one = one.parentElement) yield one
}

interface Stand {
  /** From the beginning of the page. */
  at: number
  /** How far the page is scrolled, and the parts of it that scroll by themselves. */
  scrolled: number
}
function standOf(place: HTMLElement): Stand {
  let scrolled = 0
  for (const one of around(place)) scrolled += one.scrollTop
  return { at: place.getBoundingClientRect().top + scrolled, scrolled }
}
/** The page has moved the place, and the person has not scrolled. Half a pixel is nothing. */
const isMoved = (from: Stand, to: Stand): boolean => Math.abs(from.at - to.at) > 1 && from.scrolled === to.scrolled

/** Into the window, when it is not all in it with the line around it. Nothing slides. */
function bring(place: HTMLElement): void {
  const { top, bottom } = place.getBoundingClientRect()
  // what lies under a bar that stays at the top is not in it
  let above = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
  // in a narrow window the card takes the lower part from one side to the other
  const isNarrow = window.innerWidth <= 640
  let below = window.innerHeight - (isNarrow ? CARD : 0)
  // nor is what has gone out of a part of the page that scrolls by itself: in the web app the whole page is one, under the bar
  for (const one of around(place)) {
    if (!/auto|scroll/.test(getComputedStyle(one).overflowY) || one.scrollHeight <= one.clientHeight) continue
    const part = one.getBoundingClientRect()
    above = Math.max(above, part.top)
    below = Math.min(below, part.bottom)
  }
  if (top < above + LINE || bottom > below - LINE) place.scrollIntoView({ block: isNarrow || bottom - top > below - above - 2 * LINE ? 'start' : 'center' })
}
