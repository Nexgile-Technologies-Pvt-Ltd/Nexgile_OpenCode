/** The address of the page, which says which area and which page are open. So two tabs have two areas, and a link in an email opens its page. */

export type Place =
  | { kind: 'start' }
  /** `page` is empty for the area alone; `rest` are the parts after the page, such as the id of an entry. */
  | { kind: 'area'; area: string; page: string; rest: string[] }
  | { kind: 'signed_in' }
  | { kind: 'unknown' }

/** `path` as the browser has it, `base` the path of the Runtime with a slash at its end. */
export function placeOf(path: string, base: string): Place {
  // `/agents` without its slash is the start too
  const below = path === base.slice(0, -1) ? '' : path.startsWith(base) ? path.slice(base.length) : null
  if (below === null) return { kind: 'unknown' }
  let parts: string[]
  try {
    parts = below.split('/').filter((part) => part !== '').map(decodeURIComponent)
  } catch {
    return { kind: 'unknown' }
  }
  const [first, area, page = '', ...rest] = parts
  if (first === undefined) return { kind: 'start' }
  if (first === 'areas' && area !== undefined) return { kind: 'area', area, page, rest }
  if (parts.length === 1 && first === 'signed-in') return { kind: 'signed_in' }
  return { kind: 'unknown' }
}

/** Below the address of the Runtime: `areas/finance/inbox/a1`. */
export const areaPath = (area: string, ...parts: string[]): string => ['areas', area, ...parts].map(encodeURIComponent).join('/')

export interface AddressOptions {
  /** The path of the Runtime with a slash at its end. */
  base: string
  window?: Pick<Window, 'location' | 'history' | 'addEventListener' | 'removeEventListener'>
}

export class Address {
  readonly base: string
  private readonly window: NonNullable<AddressOptions['window']>
  private readonly listeners = new Set<() => void>()
  private place: Place
  /** The person went from one page to another here. Before that, the focus is where the browser has it, as on every page that opens. */
  hasMoved = false
  private readonly moved = (): void => {
    this.hasMoved = true
    this.show()
  }
  private readonly show = (): void => {
    this.place = this.read()
    for (const listener of this.listeners) listener()
  }

  constructor({ base, window = globalThis.window }: AddressOptions) {
    this.base = base
    this.window = window
    this.place = this.read()
    window.addEventListener('popstate', this.moved)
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

  /** Goes to a page, `areas/finance/inbox`, also with a question behind it. `replace`: the button "back" does not come here again. */
  go(path: string, options: { replace?: boolean } = {}): void {
    const url = this.base + path
    if (options.replace) {
      this.window.history.replaceState(null, '', url)
      return this.show()
    }
    if (url !== this.window.location.pathname + this.window.location.search) this.window.history.pushState(null, '', url)
    this.moved()
  }

  close(): void {
    this.window.removeEventListener('popstate', this.moved)
    this.listeners.clear()
  }

  private read(): Place {
    return placeOf(this.window.location.pathname, this.base)
  }
}
