/**
 * Walks a tour. It looks at the page whenever something changes there: a step waits until its page has read what it shows, a step whose place is not there is left
 * out, and when the person does what a step says and comes to the page of the next one, the tour goes on by itself.
 *
 * What a person has seen is kept by the app with the person, so a tour is offered once, in one browser. Only the tour that is under way is remembered in this window,
 * so that it goes on after the page was loaded again.
 */
import { focusOn, hasDialog, seen } from './place.ts'
import { addressOf, type Parts, partsOf, type Tour, type TourPlace, type TourStep } from './tour.ts'

export interface TourLeft {
  /** The step at which the person is. Null: the tour was offered, or it is over. */
  step: string | null
  /** The page on which it stands. */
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
  /** The address of the page, without a slash at its beginning and without its query. */
  here(): string
  go(address: string): void
  /** Tells of each change of the address. */
  onMove(tell: () => void): () => void
  /** What the first parts of every address are here, such as the organisation. */
  parts: Parts
  may(need: Need): boolean
  read(): Promise<ToursSeen>
  keep(tour: string, left: TourLeft): Promise<void>
  /** The person has typed something that is not saved yet: no tour is offered now. */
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
  private view: TourView<Words> = NONE
  /** A dialog is open: the card waits behind it. */
  private isCovered = false
  private known: ToursSeen = { tours: [], quiet: false }
  /** Not yet, or it could not be read: then no tour comes by itself. */
  private hasRead = false
  private running: UnderWay | null
  private offered: string | null = null
  /** Those whose place was not there. */
  private left = new Set<string>()
  /** Which way the person goes, when a step is left out. */
  private isBack = false
  /** The step to which a press goes on another page. */
  private aim: string | null = null
  /** The person came to the step by a button of the card, and not by themselves. */
  private isPressed = false
  private place: HTMLElement | null = null
  private sending: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<() => void>()
  private readonly ends: Array<() => void> = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private channel: BroadcastChannel | null = null

  constructor(private readonly world: TourWorld<Words, Need>) {
    this.running = kept<UnderWay>(UNDER_WAY, world.person)
    if (this.running && !this.tourOf(this.running.tour)?.steps.some(({ id }) => id === this.running!.step)) this.running = null
  }

  readonly subscribe = (tell: () => void): (() => void) => {
    this.listeners.add(tell)
    return () => void this.listeners.delete(tell)
  }
  readonly get = (): TourView<Words> => (this.isCovered ? NONE : this.view)
  /** The place of the step on the page. */
  readonly at = (): HTMLElement | null => this.place

  /** Looks at the page from now on, until the end of it is called. */
  start(): () => void {
    const look = (): void => void (this.timer ??= setTimeout(this.look, LOOK_MS))
    const changes = new MutationObserver(look)
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'role', 'hidden', 'class', 'style', 'data-ready'] })
    window.addEventListener('resize', look)
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(CHANNEL)
      // another window of the same person: what was offered there is not offered here
      this.channel.onmessage = ({ data }: MessageEvent<{ person: string; tour: string; left: TourLeft }>) => {
        if (data.person !== this.world.person) return
        this.note(data.tour, data.left)
        if (this.offered === data.tour || data.left.quiet) this.offered = null
        this.tell()
        look()
      }
    }
    this.ends.push(() => changes.disconnect(), () => window.removeEventListener('resize', look), this.world.onMove(look), () => this.channel?.close())
    this.world.read().then((known) => {
      // what was pressed while the answer was on its way counts
      const mine = this.known
      this.known = { ...known, quiet: known.quiet || mine.quiet }
      for (const { tour, ...left } of mine.tours) this.note(tour, left)
      this.hasRead = true
      this.tell()
      look()
    }, () => {})
    look()
    return () => {
      clearTimeout(this.timer)
      this.timer = undefined
      this.point(null)
      for (const end of this.ends.splice(0)) end()
    }
  }

  /** Those that the person can take, and the number of the step at which they left one. */
  offers(): Array<{ tour: Tour<Words, Need>; at: number | null }> {
    return this.world.tours.filter((tour) => this.mayTake(tour)).map((tour) => {
      const at = this.stepsOf(tour).findIndex(({ id }) => id === this.known.tours.find((one) => one.tour === tour.id)?.step)
      return { tour, at: at > 0 ? at + 1 : null }
    })
  }

  /** From Help or from the offer. It goes on where the person left it, when that page can be found. */
  take(id: string): void {
    const tour = this.tourOf(id)
    if (!tour) return
    this.left = new Set()
    this.offered = null
    this.isBack = false
    const steps = this.stepsOf(tour)
    const before = this.known.tours.find((one) => one.tour === id)
    const trail: Record<string, string> = {}
    const last = steps.findIndex((step) => step.id === before?.step)
    if (last > 0 && before?.address && this.isPageOf(tour, steps[last]!, before.address)) trail[steps[last]!.id] = before.address
    // the page of a step can be one that nobody knows here, such as that of a project: then it begins at the last one before it that has an address
    let first = Math.max(0, last)
    while (first > 0 && this.pageOf(tour, steps[first]!, trail) === null) first--
    this.running = { tour: id, step: steps[first]!.id, trail }
    this.reach(steps[first]!)
  }

  next(): void {
    const step = this.step()
    if (!step) return
    this.isBack = false
    const next = this.beside(1)
    if (!next) return this.finish()
    if (this.reach(next)) return
    // Nobody knows the address yet, because it comes with what the person does: the press is that of the person, and it only opens something
    if (!this.place) return
    // a dialog that it opens gives the focus back to it
    focusOn(this.place)
    this.place.click()
  }

  back(): void {
    const steps = this.steps()
    const at = steps.findIndex(({ id }) => id === this.running?.step)
    const to = steps.slice(0, Math.max(0, at)).reverse().find((step) => !this.left.has(step.id) && this.pageOf(this.tour()!, step, this.running!.trail) !== null)
    if (!to) return
    this.isBack = true
    this.reach(to)
  }

  /** From a page that is not on the way. */
  goOn(): void {
    const step = this.step()
    if (step) this.reach(step)
  }

  /** The person closes it. It goes on from Help. */
  close(): void {
    this.offered = null
    this.end()
  }

  /** The person has seen it all, or wants none to come by itself any more. */
  finish(quiet = false): void {
    const id = this.offered ?? this.running?.tour
    if (id !== undefined) this.keep(id, { step: null, address: null, ...(quiet && { quiet }) })
    this.offered = null
    this.end()
  }

  private end(): void {
    this.running = null
    keepHere(UNDER_WAY, this.world.person, null)
    this.point(null)
    this.tell()
  }

  private tourOf(id: string): Tour<Words, Need> | null {
    return this.world.tours.find((tour) => tour.id === id && this.mayTake(tour)) ?? null
  }
  private tour(): Tour<Words, Need> | null {
    return this.running && this.tourOf(this.running.tour)
  }
  private mayTake(tour: Tour<Words, Need>): boolean {
    return (tour.needs === undefined || this.world.may(tour.needs)) && this.stepsOf(tour).length > 0
  }
  /** Without those for which the person has no right. */
  private stepsOf(tour: Tour<Words, Need>): TourStep<Words, Need>[] {
    return tour.steps.filter(({ needs }) => needs === undefined || this.world.may(needs))
  }
  private steps(): TourStep<Words, Need>[] {
    const tour = this.tour()
    return tour ? this.stepsOf(tour) : []
  }
  private step(): TourStep<Words, Need> | null {
    return this.steps().find(({ id }) => id === this.running?.step) ?? null
  }
  /** The next one that is not left out, or the one before. */
  private beside(way: 1 | -1): TourStep<Words, Need> | null {
    const steps = way === 1 ? this.steps() : this.steps().reverse()
    return steps.slice(steps.findIndex(({ id }) => id === this.running?.step) + 1).find(({ id }) => !this.left.has(id)) ?? null
  }

  /** Whether an address is that of the page of a step, in this organisation or area. */
  private isPageOf(tour: Tour<Words, Need>, step: TourStep<Words, Need>, address: string): boolean {
    const parts = partsOf(tour.pages[step.on]!.address, address)
    return parts !== null && Object.entries(this.world.parts).every(([name, value]) => parts[name] === undefined || parts[name] === value)
  }
  /** Where a step stands: where it was seen, or as far as its address can be told from the pages that the person has seen. */
  private pageOf(tour: Tour<Words, Need>, step: TourStep<Words, Need>, trail: Readonly<Record<string, string>>): string | null {
    if (trail[step.id] !== undefined) return trail[step.id]!
    const parts: Record<string, string> = {}
    for (const { address } of Object.values(tour.pages)) for (const one of [...Object.values(trail), this.world.here()]) Object.assign(parts, partsOf(address, one))
    return addressOf(tour.pages[step.on]!.address, { ...parts, ...this.world.parts })
  }

  /** Goes to a step. False: its page is not known yet. */
  private reach(step: TourStep<Words, Need>): boolean {
    if (this.isPageOf(this.tour()!, step, this.world.here())) {
      this.isPressed = true
      this.stand(step)
      this.look()
      return true
    }
    const address = this.pageOf(this.tour()!, step, this.running!.trail)
    if (address === null) return false
    this.isPressed = true
    // a page with something unsaved asks first, and the person may stay
    this.aim = step.id
    this.world.go(address)
    return true
  }

  private stand(step: TourStep<Words, Need>): void {
    this.aim = null
    this.running = { ...this.running!, step: step.id }
  }

  private readonly look = (): void => {
    clearTimeout(this.timer)
    this.timer = undefined
    const isCovered = hasDialog()
    if (isCovered !== this.isCovered) {
      this.isCovered = isCovered
      this.tell()
    }
    if (isCovered) return
    if (this.running) this.walk()
    else this.offer()
  }

  private walk(): void {
    const [tour, here] = [this.tour(), this.world.here()]
    const steps = this.steps()
    // the right for it is gone, or the part was switched off
    if (!tour || !this.step()) return this.end()
    const isHere = (step: TourStep<Words, Need>): boolean => !this.left.has(step.id) && this.isPageOf(tour, step, here)
    const aimed = steps.find(({ id }) => id === this.aim)
    if (aimed && isHere(aimed)) this.stand(aimed)
    let at = steps.indexOf(this.step()!)
    if (!this.isPageOf(tour, steps[at]!, here)) {
      const to = steps.slice(at + 1).find(isHere) ?? steps.slice(0, at).reverse().find(isHere)
      if (!to) {
        this.point(null)
        const count = steps.filter(({ id }) => !this.left.has(id)).length
        return this.show({ kind: 'away', tour, number: steps.slice(0, at + 1).filter(({ id }) => !this.left.has(id)).length, count })
      }
      this.isBack = steps.indexOf(to) < at
      this.isPressed = false
      this.stand(to)
      at = steps.indexOf(to)
    }
    const step = steps[at]!
    const isReady = seen(tour.pages[step.on]!.ready) !== null
    const found = isReady ? this.find(step.places) : null
    if (isReady && !found) {
      // what stood there is gone, because the person did something: the sentence stays
      if (this.view.kind === 'step' && this.view.step === step.id && this.view.says !== null) return this.point(null)
      this.left.add(step.id)
      const to = (this.isBack ? this.beside(-1) : null) ?? this.beside(1)
      if (!to) return this.finish()
      const isPressed = this.isPressed || this.isPageOf(tour, to, here)
      if (isPressed && !this.reach(to)) return this.finish()
      // nobody is taken to another page who came to this one by themselves
      if (!isPressed) {
        this.stand(to)
        this.look()
      }
      return
    }
    const wasAt = this.place
    this.point(found?.place ?? null)
    if (isReady && this.running!.trail[step.id] !== here) this.running = { ...this.running!, trail: { ...this.running!.trail, [step.id]: here } }
    keepHere(UNDER_WAY, this.world.person, this.running)
    const those = steps.filter(({ id }) => !this.left.has(id))
    const isNew = this.view.kind !== 'step' || this.view.step !== step.id || this.view.says === null
    this.show({ kind: 'step', tour, step: step.id, number: those.indexOf(step) + 1, count: those.length, says: found?.says ?? null, isFirst: this.beside(-1) === null, isLast: this.beside(1) === null })
    if (found && isNew) {
      if (wasAt !== found.place) bring(found.place)
      this.keep(tour.id, { step: step.id, address: here })
    }
  }

  private offer(): void {
    const here = this.world.here()
    if (this.offered !== null) {
      const tour = this.tourOf(this.offered)
      if (tour && this.isPageOf(tour, tour.steps[0]!, here)) return this.show(this.world.hasUnsaved() ? NONE : this.offerOf(tour))
      this.offered = null
    }
    this.show(NONE)
    if (!this.hasRead || this.known.quiet || this.world.hasUnsaved()) return
    const before = kept<string[]>(OFFERED, this.world.person) ?? []
    const tour = this.world.tours.find((one) => {
      const [first] = one.steps
      return this.mayTake(one) && !before.includes(one.id) && !this.known.tours.some(({ tour }) => tour === one.id) && this.isPageOf(one, first!, here) && seen(one.pages[first!.on]!.ready) !== null && this.find(first!.places) !== null
    })
    if (!tour) return
    this.offered = tour.id
    // also when the app cannot keep it, it does not come a second time in this window
    keepHere(OFFERED, this.world.person, [...before, tour.id])
    this.keep(tour.id, { step: null, address: null })
    this.show(this.offerOf(tour))
  }
  private offerOf(tour: Tour<Words, Need>): TourView<Words> {
    return { kind: 'offer', tour, count: this.stepsOf(tour).length }
  }

  private find(places: readonly TourPlace<Words>[]): { place: HTMLElement; says: Words } | null {
    for (const { at, says } of places) {
      const place = seen(at)
      if (place) return { place, says }
    }
    return null
  }

  /** The mark around the place is an attribute of it, so it moves with it and covers nothing. */
  private point(place: HTMLElement | null): void {
    if (place === this.place) return void place?.setAttribute('data-tour-place', '')
    this.place?.removeAttribute('data-tour-place')
    place?.setAttribute('data-tour-place', '')
    this.place = place
    this.tell()
  }

  private note(tour: string, { step, address, quiet = false }: TourLeft): void {
    const { tours, quiet: was } = this.known
    this.known = { tours: [...tours.filter((one) => one.tour !== tour), { tour, step, address }], quiet: was || quiet }
  }

  private keep(tour: string, left: TourLeft): void {
    this.note(tour, left)
    this.channel?.postMessage({ person: this.world.person, tour, left })
    // one after the other, so that the last one stays. What cannot be kept is not said: the tour goes on without it
    this.sending = this.sending.then(() => this.world.keep(tour, left)).catch(() => {})
  }

  private show(view: TourView<Words>): void {
    if (JSON.stringify(view) === JSON.stringify(this.view)) return
    this.view = view
    this.tell()
  }
  private tell(): void {
    for (const tell of [...this.listeners]) tell()
  }
}

/** Into the window, when it is not all in it. Nothing slides. */
function bring(place: HTMLElement): void {
  const { top, bottom } = place.getBoundingClientRect()
  if (top < 0 || bottom > window.innerHeight) place.scrollIntoView({ block: bottom - top > window.innerHeight ? 'start' : 'center' })
}
