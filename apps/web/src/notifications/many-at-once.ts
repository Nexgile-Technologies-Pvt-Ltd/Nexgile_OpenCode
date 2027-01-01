/**
 * What the person sees when very much happens at once: a hundred agents finish within a minute, or somebody starts a thousand threads from a list.
 *
 * Each notification had a notice of its own, one behind the other, and each stays until it was in front for as long as its words take to read
 * (`@/lib/toast-time`). Two hundred of them lay over the lower right of the page for more than half an hour, over the buttons there too, and a page that draws
 * so many stands still meanwhile. So at most three lie there. With more, the ones that only say that something is over go, and one notice tells how many
 * notifications are unread and leads to the inbox, which has them all. What waits for the person keeps a notice of its own as long as there is room.
 *
 * What the page in front of the person says already is marked read: one call for all that came while the last call was on its way.
 */
import { READ_IDS_PER_CALL } from './inbox-store'

/** So many the notices' library draws of a pile. */
export const NOTICES_AT_ONCE = 3
/** How often the number of the one notice may change while more and more comes in. */
export const COUNT_EVERY_MS = 500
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
    const there = new Set(toasts.getToasts().map(({ id }) => id))
    this.single = this.single.filter(({ id }) => there.has(id) && id !== options.id)
    const isTogether = there.has(ALL_TOGETHER)
    if (!isTogether) this.gathered = 0
    this.isCounted = false
    const ones = [...this.single, { id: options.id, waits }]
    if (ones.length + (isTogether ? 1 : 0) <= NOTICES_AT_ONCE && (waits || !isTogether)) {
      this.single = ones
      toasts(title, options)
      return
    }
    // one place is for the notice that tells of all
    this.single = ones.filter((one) => one.waits).slice(1 - NOTICES_AT_ONCE)
    const stay = new Set(this.single.map(({ id }) => id))
    for (const { id } of ones) if (!stay.has(id) && id !== options.id) toasts.dismiss(id)
    this.gathered += ones.length - stay.size
    if (stay.has(options.id)) toasts(title, options)
    if (!isTogether) this.say(this.number())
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
