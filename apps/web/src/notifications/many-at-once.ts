/**
 * What the person sees when very much happens at once: a hundred agents finish within a minute, or somebody starts a thousand threads from a list.
 *
 * Each notification had a notice of its own, one behind the other, and each stays until it was in front for as long as its words take to read
 * (`@/lib/toast-time`). Two hundred of them lay over the lower right of the page for more than half an hour, over the buttons there too, and a page that draws
 * so many stands still meanwhile. So at most three lie there. With more, the ones that only say that something is over go, and one notice tells how many
 * notifications are unread and leads to the inbox, which has them all. What waits for the person keeps a notice of its own as long as there is room.
 *
 * A tab in the background tells the desktop, which shows one after another and keeps each (`DesktopPile`). Whoever opens their computer in the morning is
 * told in one moment what came in the night: three have a notification of their own, and one tells of all the others.
 *
 * What the page in front of the person says already is marked read: one call for all that came while the last call was on its way.
 */
import { READ_IDS_PER_CALL } from './inbox-store'

/** So many the notices' library draws of a pile. */
export const NOTICES_AT_ONCE = 3
/** How often the number of the one notice may change while more and more comes in. */
export const COUNT_EVERY_MS = 500
/**
 * What comes within so short a time is looked at together. The library draws each notice in a turn of its own, and the order to take one away that is not
 * drawn yet is lost: of a hundred that came in one moment, when a page was back from a tunnel, eighty lay there one behind the other (#2568).
 */
export const GATHER_MS = 100
/** The notice for all. */
export const ALL_TOGETHER = 'nexgile-notifications'

export interface NoticeOptions {
  id: string
  description?: string
  action?: { label: string; onClick: () => void }
}

/** sonner's `toast`. */
export interface Toasts {
  (title: string, options: NoticeOptions): unknown
  dismiss(id: string): unknown
  /** Those that nobody has closed and whose time is not over. */
  getToasts(): { id: string | number }[]
}

export interface PileDeps {
  /** What the one notice for all says, and where it leads. */
  together(count: number): { title: string } & Pick<NoticeOptions, 'action'>
  setTimeout(work: () => void, ms: number): unknown
}

interface Lying {
  id: string
  /** It waits for the person: an agent asks, a budget is used up. */
  waits: boolean
}

export class NoticePile {
  /** The library comes with the first notice. */
  private toasts: Toasts | null = null
  /** Those with a notice of their own, the oldest first. */
  private single: Lying[] = []
  /** Those that came just now. */
  private readonly come = new Map<string, Lying & { title: string; options: NoticeOptions }>()
  /** How many came without a notice of their own since the notice for all lies there. */
  private gathered = 0
  /** How many are unread, and whether the platform said so after the last notification came: it tells the number a moment later. */
  private unread = 0
  private isCounted = false
  private said = 0
  private isCounting = false

  constructor(private readonly deps: PileDeps) {}

  show(toasts: Toasts, title: string, options: NoticeOptions, waits: boolean): void {
    this.toasts = toasts
    this.isCounted = false
    this.come.set(options.id, { id: options.id, waits, title, options })
    if (this.come.size === 1) this.deps.setTimeout(() => this.lay(toasts), GATHER_MS)
  }

  private lay(toasts: Toasts): void {
    const come = [...this.come.values()]
    this.come.clear()
    const there = new Set(toasts.getToasts().map(({ id }) => id))
    this.single = this.single.filter(({ id }) => there.has(id) && !come.some((one) => one.id === id))
    const isTogether = there.has(ALL_TOGETHER)
    if (!isTogether) this.gathered = 0
    const ones: Lying[] = [...this.single, ...come]
    if (ones.length + (isTogether ? 1 : 0) <= NOTICES_AT_ONCE && (!isTogether || come.every(({ waits }) => waits))) {
      this.single = ones
      for (const { title, options } of come) toasts(title, options)
      return
    }
    // one place is for the notice that tells of all
    this.single = ones.filter((one) => one.waits).slice(1 - NOTICES_AT_ONCE)
    const stay = new Set(this.single.map(({ id }) => id))
    for (const { id } of ones) if (there.has(id) && !stay.has(id)) toasts.dismiss(id)
    this.gathered += ones.length - stay.size
    if (!isTogether) this.say(this.number())
    for (const { id, title, options } of come) if (stay.has(id)) toasts(title, options)
    this.tell()
  }

  /** The platform said how many are unread. */
  count(unread: number): void {
    this.unread = unread
    this.isCounted = true
    if (!this.isTogether()) return
    // read in the inbox, in another tab or on another device
    if (unread === 0) this.toasts?.dismiss(ALL_TOGETHER)
    else this.tell()
  }

  private isTogether(): boolean {
    return this.toasts?.getToasts().some(({ id }) => id === ALL_TOGETHER) ?? false
  }

  private tell(): void {
    if (this.isCounting) return
    const count = this.number()
    // the same number again would begin the notice's time anew
    if (count !== this.said) this.say(count)
    this.isCounting = true
    this.deps.setTimeout(() => {
      this.isCounting = false
      if (this.number() !== this.said && this.isTogether()) this.tell()
    }, COUNT_EVERY_MS)
  }

  private number(): number {
    return this.isCounted ? this.unread : Math.max(this.unread, this.gathered)
  }

  private say(count: number): void {
    this.said = count
    const { title, action } = this.deps.together(count)
    this.toasts?.(title, { id: ALL_TOGETHER, ...(action ? { action } : {}) })
  }
}

/** So many have a notification of their own on the desktop within so long a time. The one for all is renewed no more often than that either. */
export const DESKTOP_AT_ONCE = 3
export const DESKTOP_WITHIN_MS = 10_000

export interface DesktopDeps {
  /** Shows the one for all, in the place of the one before. */
  together(count: number): unknown
  setTimeout(work: () => void, ms: number): unknown
  now(): number
}

export class DesktopPile {
  /** When those with a notification of their own were shown. */
  private own: number[] = []
  /** How many came without one since the last that told of all. */
  private gathered = 0
  private unread = 0
  private isCounted = false
  private saidAt = -Infinity
  private isWaiting = false

  constructor(private readonly deps: DesktopDeps) {}

  /** `one` shows it by itself, and says whether the browser let it. */
  show(one: () => boolean): boolean {
    const now = this.deps.now()
    this.isCounted = false
    this.own = this.own.filter((at) => now - at < DESKTOP_WITHIN_MS)
    if (this.own.length < DESKTOP_AT_ONCE) {
      if (!one()) return false
      this.own.push(now)
      return true
    }
    this.gathered++
    this.wait()
    return true
  }

  /** The platform said how many are unread. It says so after the notifications, and a browser lets the clock of a hidden tab wait for up to a minute. */
  count(unread: number): void {
    this.unread = unread
    this.isCounted = true
    if (this.mayTell()) this.tell()
  }

  private mayTell(): boolean {
    return this.gathered > 0 && this.deps.now() - this.saidAt >= DESKTOP_WITHIN_MS
  }

  private wait(): void {
    if (this.isWaiting) return
    this.isWaiting = true
    this.deps.setTimeout(() => {
      this.isWaiting = false
      if (this.mayTell()) this.tell()
      else if (this.gathered > 0) this.wait()
    }, Math.max(COUNT_EVERY_MS, this.saidAt + DESKTOP_WITHIN_MS - this.deps.now()))
  }

  private tell(): void {
    this.saidAt = this.deps.now()
    const count = this.isCounted ? this.unread : Math.max(this.unread, this.gathered)
    this.gathered = 0
    // read on another device meanwhile
    if (count > 0) this.deps.together(count)
  }
}

/** Marks read what came while its page was in front of the person. Nobody pressed anything, so nobody is told when it fails: it stays unread in the inbox. */
export class ReadTogether {
  private readonly waiting = new Set<string>()
  private isOnItsWay = false

  constructor(private readonly read: (ids: string[]) => Promise<void>) {}

  async add(id: string): Promise<void> {
    this.waiting.add(id)
    if (this.isOnItsWay) return
    this.isOnItsWay = true
    try {
      while (this.waiting.size > 0) {
        const ids = [...this.waiting].slice(0, READ_IDS_PER_CALL)
        for (const one of ids) this.waiting.delete(one)
        await this.read(ids).catch(() => undefined)
      }
    } finally {
      this.isOnItsWay = false
    }
  }
}
