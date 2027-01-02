/** The address of the page, which says which area and which page are open. So two tabs have two areas, and a link in an email opens its page. */

export type Place =
  | { kind: 'start' }
  /** `page` is empty for the area alone; `rest` are the parts after the page, such as the id of an entry. */
  | { kind: 'area'; area: string; page: string; rest: string[] }
  /** The pages for employees. `area` is empty for the front alone, and `page` for the first one. */
  | { kind: 'work'; area: string; page: string; rest: string[] }
  | { kind: 'signed_in' }
  /** The page of somebody outside the company. `link` is what stands behind the "#", which no server gets. */
  | { kind: 'outside'; area: string; link: string }
  | { kind: 'unknown' }

/**
 * An id with signs behind it that no id has, or in capital letters. Mail programs take the full stop or the bracket after a link into it, and
 * what a chat adds to an address comes in with a question mark that is written as `%3F`.
 */
const ID_AND_MORE = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:[\s.,;:!'"“”„‘’«»()[\]{}>*_|\\]*|[?&#<].*)$/is
const idIn = (part: string): string => ID_AND_MORE.exec(part)?.[1]!.toLowerCase() ?? part
/** The same for the name of an area or of a page: no such name has other signs than these. */
const NAME_AND_MORE = /^([a-z][a-z0-9-]*)(?:[\s.,;:!'"“”„‘’«»()[\]{}>*_|\\]*|[?&#<].*)$/is
const nameIn = (part: string): string => NAME_AND_MORE.exec(part)?.[1]!.toLowerCase() ?? part

/** `path` as the browser has it, `base` the path of the Runtime with a slash at its end, `fragment` with its "#". */
export function placeOf(path: string, base: string, fragment = ''): Place {
  // `/agents` without its slash is the start too
  const below = path === base.slice(0, -1) ? '' : path.startsWith(base) ? path.slice(base.length) : null
  if (below === null) return { kind: 'unknown' }
  let parts: string[]
  try {
    parts = below.split('/').filter((part) => part !== '').map(decodeURIComponent)
  } catch {
    return { kind: 'unknown' }
  }
  const [first, whose, which = '', ...rest] = parts
  if (first === undefined) return { kind: 'start' }
  const [area, page] = [whose && nameIn(whose), nameIn(which)]
  if (first === 'areas' && area !== undefined) return { kind: 'area', area, page, rest: rest.map(idIn) }
  if (first === 'work') return { kind: 'work', area: area ?? '', page, rest: rest.map(idIn) }
  // a program that writes the address anew can write the "#" as `%23`, and then the link comes with the path
  if (parts.length === 2 && first === 'answer') return { kind: 'outside', area: area!, link: fragment.slice(1) || /^[^#]*#(.*)$/s.exec(whose!)?.[1] || '' }
  if (parts.length === 1 && first === 'signed-in') return { kind: 'signed_in' }
  return { kind: 'unknown' }
}

/** Below the address of the Runtime: `areas/finance/inbox/a1`. */
export const areaPath = (area: string, ...parts: string[]): string => ['areas', area, ...parts].map(encodeURIComponent).join('/')
/** The same for the pages for employees: `work/finance/chat`. */
export const workPath = (area: string, ...parts: string[]): string => ['work', area, ...parts].map(encodeURIComponent).join('/')

/**
 * Parts of the Console, such as the card of an approval, stand on the pages for employees too, and there their ways lead to those pages. Null: employees
 * have no such page, and then nothing says that somebody else has one.
 */
export function pathAtWork(path: string, area: string): string | null {
  const [, way, question] = /^([^?]*)(.*)$/s.exec(path)!
  const [first, of, page, ...rest] = way!.split('/').filter((part) => part !== '').map(decodeURIComponent)
  if (first === 'work') return path
  if (first === undefined) return workPath(area)
  if (first !== 'areas' || of !== area) return null
  const to = (...parts: string[]): string => workPath(area, ...parts) + question
  if (page === undefined) return to()
  if (page === 'inbox') return rest[0] === 'unknown' ? null : to('cases', 'asked', ...rest)
  if (page === 'runs') return rest.length > 1 ? null : to('cases', ...rest)
  if (page === 'starts') return to('forms', ...rest)
  if (page === 'conversations') return to('chat', ...rest)
  if (page === 'memory') return rest.length === 0 || rest[0] === 'me' ? to('about-me') : null
  return null
}

interface Going {
  replace?: boolean
  isByPerson?: boolean
  /** Which one of the links of the page that lead there was pressed, from 0. */
  nth?: number
}
/** Whose words an entry of the browser's history keeps. */
const WHO = 'who'
const withoutQuestion = (path: string): string => path.replace(/\?.*$/s, '')

export interface AddressOptions {
  /** The path of the Runtime with a slash at its end. */
  base: string
  window?: Pick<Window, 'location' | 'history' | 'scrollY' | 'addEventListener' | 'removeEventListener'>
}

export class Address {
  readonly base: string
  private readonly window: NonNullable<AddressOptions['window']>
  private readonly listeners = new Set<() => void>()
  private place: Place
  private page: string
  /** The person went from one page to another here. Before that, the focus is where the browser has it, as on every page that opens. */
  hasMoved = false
  /** Grows each time that the person goes somewhere. With the same number they are still where they were, whatever the page itself wrote into its address. */
  visits = 0
  /** Grows with each other page that shows, whoever has led there. Another search or filter of the same page is the same page. */
  pages = 0
  /** Where the person went from each address the last time, and by which of its links. */
  private readonly wentTo = new Map<string, { url: string; nth: number }>()
  /** After the button "back": the address to which they had gone from this page. The link to it is where they were, or the one with this number when several lead there. */
  cameBackFrom: string | null = null
  cameBackBy = 0
  /** What `keepSoon` has still to write. */
  private readonly soon = new Map<string, unknown>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private person: string | null = null
  private readonly moved = (): void => {
    this.hasMoved = true
    this.visits++
    this.show()
  }
  private readonly popped = (): void => {
    this.soon.clear()
    const went = this.wentTo.get(this.full())
    ;[this.cameBackFrom, this.cameBackBy] = [went?.url ?? null, went?.nth ?? 0]
    this.moved()
  }
  private readonly show = (): void => {
    const before = this.page
    this.place = this.read()
    this.page = withoutQuestion(this.here())
    if (this.page !== before) this.pages++
    for (const listener of this.listeners) listener()
  }

  constructor({ base, window = globalThis.window }: AddressOptions) {
    this.base = base
    this.window = window
    this.place = this.read()
    this.page = withoutQuestion(this.here())
    window.addEventListener('popstate', this.popped)
  }

  readonly get = (): Place => this.place

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The path in the address bar with its question, below the address of the Runtime and with a slash in front: where a sign-in comes back to. */
  here(): string {
    const { pathname, search } = this.window.location
    return `/${pathname.startsWith(this.base) ? pathname.slice(this.base.length) : ''}${search}`
  }

  /** What stands behind the "?" of the address, such as the search of a list. */
  query(): URLSearchParams {
    return new URLSearchParams(this.window.location.search)
  }

  /** Where a way inside the Console leads from the page that is open (`pathAtWork`). Null: nowhere. */
  leadsTo(path: string): string | null {
    return this.place.kind === 'work' ? pathAtWork(path, this.place.area) : path
  }

  /**
   * Goes to a page, `areas/finance/inbox`, also with a question behind it. `replace`: the button "back" does not come here again. `isByPerson`: it still is the
   * person who goes there, by something that is done now, so the keyboard goes along.
   */
  go(path: string, { replace = false, isByPerson = !replace, nth = 0 }: Going = {}): void {
    const to = this.leadsTo(path)
    if (to === null) return
    const url = this.base + to
    this.cameBackFrom = null
    if (replace) {
      this.window.history.replaceState(null, '', url)
      return isByPerson ? this.moved() : this.show()
    }
    if (url !== this.full()) {
      this.wentTo.set(this.full(), { url, nth })
      // the browser knows it too, but gives up when the page is not that long yet as it comes back (ui/came-back.ts)
      this.keepNow()
      this.keep('down', Math.round(this.window.scrollY))
      this.window.history.pushState(null, '', url)
    }
    this.moved()
  }

  /** What somebody has opened on the page of this address, such as how many lines of a list: it is there again after "back", "forward" and a reload, and not for a new visit. */
  kept(name: string): unknown {
    return this.ofEntry()?.[name]
  }
  keep(name: string, value: unknown): void {
    this.window.history.replaceState({ ...this.ofEntry(), ...(this.person !== null && { [WHO]: this.person }), [name]: value }, '')
  }
  /** Who is here. "Back" also leads to the pages of whoever had this tab before, and what they looked for there is not for the next one. */
  isFor(person: string): void {
    this.person = person
  }
  private ofEntry(): Record<string, unknown> | null {
    const state = this.window.history.state as Record<string, unknown> | null
    const who = state?.[WHO]
    return who === undefined || this.person === null || who === this.person ? state : null
  }
  /** The same for words while somebody types them: a browser takes only so many changes of its history in a while, and then the next page does not open either. */
  keepSoon(name: string, value: unknown): void {
    this.soon.set(name, value)
    clearTimeout(this.timer)
    this.timer = setTimeout(this.keepNow, 300)
  }
  private readonly keepNow = (): void => {
    for (const [name, value] of this.soon) this.keep(name, value)
    this.soon.clear()
  }

  /**
   * `go` for what leads on when an answer comes, such as to what was made, or back to the list after a deletion. Taken at the press, it goes only as long as the person is
   * still there: whoever went on to another page before the answer came stays on that page. Only from what is gone they are led to its list, also when they went away and came
   * back; from a form for a new one they are not, because they may have begun with the next. It says whether it went.
   */
  wayOn(): (path: string, options?: Going) => boolean {
    const [visits, from] = [this.visits, withoutQuestion(this.here())]
    return (path, options) => {
      const isGone = withoutQuestion(this.here()) === from && !from.endsWith('/new') && from.startsWith(`/${withoutQuestion(path)}/`)
      if (this.visits !== visits && !isGone) return false
      this.go(path, options)
      return true
    }
  }

  /**
   * The address as the page that is open has it: its `go` leads on only from there, whoever calls it and however late. So nobody is taken away who is on another page by
   * then. Where one page shows one of several things, `wayOn` also knows whether the same one is still open.
   */
  ofPage(): Address {
    const [pages, leadOn] = [this.pages, this.wayOn()]
    const go: Address['go'] = (to, how) => void (this.pages === pages ? this.go(to, how) : leadOn(to, how))
    return Object.create(this, { go: { value: go } }) as Address
  }

  close(): void {
    this.window.removeEventListener('popstate', this.popped)
    this.listeners.clear()
  }

  private full(): string {
    return this.window.location.pathname + this.window.location.search
  }

  private read(): Place {
    const { pathname, hash } = this.window.location
    return placeOf(pathname, this.base, hash)
  }
}
