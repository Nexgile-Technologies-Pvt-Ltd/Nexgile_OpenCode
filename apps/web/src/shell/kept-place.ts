/**
 * Where a person was in the long lists of a page (#1635). "Back", "forward" and a reload bring it again: how far down each list was, how much
 * of it had been asked for, what was unfolded, and the link that they followed. A visit by a link begins at the top. A browser does this by
 * itself only for pages that scroll as a whole, and the pages of Studio and Specs scroll inside of the app's frame.
 *
 * - A list that scrolls has `data-keeps-place` with a name that it has alone on its page. The `<details>` in it are kept without more.
 * - Opening and closing the sheet beside a list (`specs/components/sheet-address.ts`) is a step in the history too, but the list stays as it is.
 * - A list that comes in pages asks `keptPlace` how much to read at first, and says with `useKeepPlace` how much there is.
 *
 * Every entry of the browser's history has a name in `history.state`; what is kept is in the tab only (`sessionStorage`), and gone when the
 * person signs out. It holds numbers, ids and addresses, and no text of anybody.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { LISTS } from '../steady-place'
import { keepPlaces } from './router'

/** How far down a list was. What is not in the window has only about its height (`content-visibility`), so the numbers of pixels alone would not do. */
interface Spot {
  top: number
  /** What stood at the upper edge: the way to it, each time the number of the child, and how far from the edge it began. Empty: nothing did. */
  path: readonly number[]
  off: number
  /** Whether it is still the same: what it is, and a sum of its words. */
  like: string
}
interface Kept {
  spots: Record<string, Spot>
  /** The `<details>` that were open. */
  unfolded: readonly string[]
  /** The address of the link that had the focus, and its number among those that lead there: the menu may have one too. */
  link: string | null
  linkAt?: number
  values: Record<string, unknown>
}

const KEY = 'nexgile.studio.places'
/** So many entries of the history are kept, the last ones. */
const MOST = 50

let known: Map<string, Kept> | null = null
function entries(): Map<string, Kept> {
  if (known) return known
  try {
    known = new Map((JSON.parse(window.sessionStorage.getItem(KEY) ?? '[]') as [string, Kept][]).filter(([, kept]) => isKept(kept)))
  } catch {
    known = new Map()
  }
  return known
}
/** A tab that is open since another version of the page may have kept it in another form. */
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isSpot = (spot: unknown): boolean => isGroup(spot) && Array.isArray(spot.path) && typeof spot.top === 'number' && typeof spot.off === 'number'
const isKept = (kept: unknown): boolean => isGroup(kept) && isGroup(kept.spots) && Object.values(kept.spots).every(isSpot) && Array.isArray(kept.unfolded) && isGroup(kept.values)
function store(): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify([...entries()].slice(-MOST)))
  } catch {
    // A browser that keeps nothing: a reload begins at the top
  }
}

const inState = (): string | null => {
  const name = (window.history.state as { place?: unknown } | null)?.place
  return typeof name === 'string' ? name : null
}
const nameEntry = (name: string): void => window.history.replaceState({ ...(window.history.state as object | null), place: name }, '')
let made = 0
/** The entry of the history that the page belongs to, its path, and how many sheets are open in it. */
let [current, path, sheets] = ['', '', 0]
const sheetsNow = (): number => Number((window.history.state as { sheetSteps?: unknown } | null)?.sheetSteps) || 0

/** What a page scrolls in and the next page may keep, however far down the one before was: the shell's `main`, and the part below the bar of a project's page. */
const PAGE = 'main, [data-page-scroll]'
const lists = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(LISTS)]
const nameOf = (list: HTMLElement): string => list.dataset.keepsPlace ?? 'main'
/** Numbers do not count: "3 minutes ago" is the line that was "2 minutes ago". */
function likeOf(one: Element): string {
  const words = (one.textContent ?? '').replace(/\d+/g, '')
  let sum = 0
  for (let at = 0; at < words.length && at < 400; at++) sum = (sum * 31 + words.charCodeAt(at)) | 0
  return `${one.tagName} ${sum}`
}
function spotOf(list: HTMLElement): Spot {
  const { top: edge, left, width } = list.getBoundingClientRect()
  const top = Math.round(list.scrollTop)
  const at = top === 0 ? null : document.elementFromPoint(left + width / 2, edge + 1)
  if (!at || at === list || !list.contains(at)) return { top, path: [], off: 0, like: '' }
  // Between two rows the point hits what is around them: down to the smallest thing that the edge goes through, or that begins just below it
  let one = at
  const offOf = () => one.getBoundingClientRect().top - edge
  while (offOf() < 0) {
    const inside = [...one.children].find((child) => child.getBoundingClientRect().bottom > edge + 1)
    if (!inside) break
    one = inside
  }
  const path: number[] = []
  for (let up = one; up !== list; up = up.parentElement!) path.unshift([...up.parentElement!.children].indexOf(up))
  return { top, path, off: offOf(), like: likeOf(one) }
}
/** How far a list still is from where it was. */
function missing(list: HTMLElement, { top, path, off, like }: Spot): number {
  const one = path.length === 0 ? undefined : path.reduce<Element | undefined>((at, index) => at?.children[index], list)
  return one && likeOf(one) === like ? one.getBoundingClientRect().top - list.getBoundingClientRect().top - off : top - list.scrollTop
}

/** A `<details>` by its data attributes and its number among those that have the same ones. A list in a list has its own. */
function folds(list: HTMLElement): Map<string, HTMLDetailsElement> {
  const [found, count] = [new Map<string, HTMLDetailsElement>(), new Map<string, number>()]
  for (const one of list.querySelectorAll('details')) {
    if (one.closest(LISTS) !== list) continue
    const kind = `${nameOf(list)}:${Object.keys(one.dataset).sort().join()}`
    const number = count.get(kind) ?? 0
    count.set(kind, number + 1)
    found.set(`${kind}:${number}`, one)
  }
  return found
}
/** What the page still has to bring again. Null: all of it is there, or the person has gone on. */
let waiting: { spots: Map<string, Spot>; unfolded: Set<string>; link: string | null; linkAt: number; end(): void } | null = null
const linksTo = (href: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(`:is(${LISTS}) a[href="${CSS.escape(href)}"]`)]

/** A menu that is made of a `<details>` lies over the page. Nobody who comes back wants to see it open again. */
const isMenu = (one: HTMLDetailsElement): boolean => [...one.children].some((part) => getComputedStyle(part).position === 'absolute')

const values = new Map<string, () => unknown>()
function leave(): void {
  const link = document.activeElement?.closest<HTMLAnchorElement>(`:is(${LISTS}) a[href]`)
  const href = link?.getAttribute('href')
  const all = lists()
  const kept: Kept = {
    // Whoever goes on before a list was there again still wants it where it was
    spots: { ...Object.fromEntries(all.map((list) => [nameOf(list), spotOf(list)])), ...Object.fromEntries(waiting?.spots ?? []) },
    unfolded: [...new Set([...all.flatMap((list) => [...folds(list)].flatMap(([name, one]) => (one.open && !isMenu(one) ? [name] : []))), ...(waiting?.unfolded ?? [])])],
    ...(link && href ? { link: href, linkAt: linksTo(href).indexOf(link) } : { link: waiting?.link ?? null, linkAt: waiting?.linkAt }),
    values: Object.fromEntries([...values].map(([name, now]) => [name, now()])),
  }
  // The last one is at the end
  entries().delete(current)
  entries().set(current, kept)
}

function arrive(isBack: boolean): void {
  waiting?.end()
  const name = inState()
  if (name === null) nameEntry(current = `${Date.now().toString(36)}-${made++}`)
  else current = name
  const kept = name !== null && isBack ? entries().get(name) : undefined
  const isSheet = path === window.location.pathname && sheets !== sheetsNow()
  if (kept && !isSheet) bringAgain(kept)
  else if (path !== window.location.pathname) for (const page of document.querySelectorAll(PAGE)) page.scrollTo({ top: 0 })
  ;[path, sheets] = [window.location.pathname, sheetsNow()]
}

/** A page knows better where the person stands now, such as at the last one that they read (`specs/components/walk/last-read.ts`): nothing more is brought again. */
export const letPlaceGo = (): void => waiting?.end()

const ACTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
/** Alt and an arrow, or a button at the side of the mouse: the person goes back, and does nothing on the page. */
function goesBack(event: Event): boolean {
  if (event instanceof KeyboardEvent) return event.altKey || event.metaKey || /^(?:Alt|Meta|Browser)/.test(event.key)
  return event instanceof MouseEvent && event.button > 2
}

/** So many times after a change of the page, once each time that it is drawn: what comes into the window gets its true height only then. */
const DRAWN = 10
/** What has not come by then is no part of coming back any more: a page that goes on by itself, such as an agent's answer, moves as it wants. */
const COMES_WITHIN_MS = 30_000

function bringAgain({ spots, unfolded, link, linkAt = 0 }: Kept): void {
  const wanted = waiting = { spots: new Map(Object.entries(spots)), unfolded: new Set(unfolded), link, linkAt, end }
  /** Again after each change of the page: the lists come one after the other, and one that is read again is empty for a moment. */
  const put = () => {
    for (const list of lists()) {
      if (wanted.unfolded.size > 0) {
        for (const [name, details] of folds(list)) if (wanted.unfolded.delete(name)) details.open = true
      }
      const spot = wanted.spots.get(nameOf(list))
      const by = spot ? missing(list, spot) : 0
      if (Math.abs(by) > 1) list.scrollTop += by
    }
    putFocus()
  }
  let frame = 0
  const putWhileDrawn = (times = DRAWN) => {
    cancelAnimationFrame(frame)
    put()
    if (times > 0) frame = requestAnimationFrame(() => putWhileDrawn(times - 1))
  }
  let wasThere = false
  /**
   * A page gives the focus to its heading when it comes, and once more when it was lost. Whoever comes back to a link goes on there. Its row
   * can go again, such as that of what was just deleted, which the list still had for a moment: then they go on at the heading.
   */
  const putFocus = () => {
    if (link === null || !(isFocusLost() || document.activeElement?.matches('h1, h2, main'))) return
    const there = linksTo(link)[linkAt]
    there?.focus({ preventScroll: true })
    if (there) wasThere = true
    else if (wasThere && isFocusLost()) document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true })
  }
  const watch = new MutationObserver(() => putWhileDrawn())
  const late = setTimeout(end, COMES_WITHIN_MS)
  function end() {
    clearTimeout(late)
    watch.disconnect()
    cancelAnimationFrame(frame)
    for (const name of ACTS) window.removeEventListener(name, onAct, true)
    document.removeEventListener('scroll', onScroll, true)
    document.removeEventListener('focusin', putFocus)
    if (waiting === wanted) waiting = null
  }
  const onAct = (event: Event) => {
    if (!goesBack(event)) end()
  }
  /** Something else moved a list that is long enough again: the person, or a page that shows something. */
  const onScroll = ({ target }: Event) => {
    if (!(target instanceof HTMLElement) || !target.matches(LISTS)) return
    const spot = wanted.spots.get(nameOf(target))
    if (spot && Math.abs(missing(target, spot)) > 1 && target.scrollHeight - target.clientHeight >= spot.top) wanted.spots.delete(nameOf(target))
  }
  watch.observe(document.body, { childList: true, subtree: true })
  for (const name of ACTS) window.addEventListener(name, onAct, { capture: true, passive: true })
  document.addEventListener('scroll', onScroll, true)
  document.addEventListener('focusin', putFocus)
  putWhileDrawn()
}

function stay(): void {
  if (inState() === null) nameEntry(current)
}

/** For an area of the app, around its pages. */
export function useKeptPlaces(): void {
  useLayoutEffect(() => {
    const stop = keepPlaces({ leave, arrive, stay })
    const keep = () => {
      leave()
      store()
    }
    // Some phones close a tab in the background without a word
    const onHide = () => { if (document.visibilityState === 'hidden') keep() }
    // After a reload too
    arrive(true)
    window.addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      stop()
      waiting?.end()
      window.removeEventListener('pagehide', keep)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [])
}

/** The most of a list that is read at once for somebody who comes back. */
export const KEPT_AT_MOST = 1000

/** What was kept under this name when the person left this entry of the history. */
export function keptPlace(name: string): unknown {
  if (typeof window === 'undefined') return undefined
  const entry = inState()
  return entry === null ? undefined : entries().get(entry)?.values[name]
}
/** How much of a list there was, or 0. */
export function keptCount(name: string): number {
  const count = keptPlace(name)
  return typeof count === 'number' ? Math.min(count, KEPT_AT_MOST) : 0
}

/** Pairs of a name and a value, as a `Map` takes them. */
export function keptPairs<Value>(name: string): [string, Value][] {
  const kept = keptPlace(name)
  return Array.isArray(kept) ? kept.filter((one): one is [string, Value] => Array.isArray(one) && one.length === 2 && typeof one[0] === 'string') : []
}

/** Keeps `value` with the place. Undefined: nothing. While a list is still read again, give what `keptPlace` said. */
export function useKeepPlace(name: string, value: unknown): void {
  const now = useRef(value)
  useLayoutEffect(() => {
    now.current = value
  })
  useLayoutEffect(() => {
    const get = () => now.current
    values.set(name, get)
    return () => {
      if (values.get(name) === get) values.delete(name)
    }
  }, [name])
}

/** How many lines of a list are shown that grows with a button: as many as there were for whoever comes back. Another question (`of`) begins with `first` again. */
export function useKeptMost(name: string, first: number, of = ''): [most: number, setMost: (next: number) => void] {
  const [now, setNow] = useState(() => ({ of, most: Math.max(first, keptCount(name)) }))
  const most = now.of === of ? now.most : first
  useKeepPlace(name, most > first ? most : undefined)
  return [most, useCallback((next: number) => setNow({ of, most: next }), [of])]
}

/** What the person opened (true) and closed in a list, by the ids of its lines. */
export function useKeptTurned(name: string): [turned: ReadonlyMap<string, boolean>, setTurned: (next: ReadonlyMap<string, boolean>) => void] {
  const [turned, setTurned] = useState<ReadonlyMap<string, boolean>>(() => new Map(keptPairs<boolean>(name)))
  useKeepPlace(name, turned.size > 0 ? [...turned] : undefined)
  return [turned, setTurned]
}

/**
 * For a list that asks for its next part itself: whoever comes back gets as many lines as there were, one part after the other. `count`: the lines that stand
 * there, null before the first answer. `more`: asks for the next part; null while there is none, or while one is on its way.
 */
export function useMoreAgain(name: string, count: number | null, more: (() => void) | null): void {
  const wanted = useRef(keptCount(name))
  const isShort = count === null || (count < wanted.current && count > 0)
  useKeepPlace(name, isShort && wanted.current > 0 ? wanted.current : count)
  const ask = useRef(more)
  useLayoutEffect(() => { ask.current = more })
  const isFree = more !== null
  useEffect(() => {
    if (count === null) return
    if (!isShort) wanted.current = 0
    else ask.current?.()
  }, [count, isShort, isFree])
}

/** Something that was opened, such as a row of a list. */
export function useKeptOpen(name: string): [isOpen: boolean, setOpen: (isOpen: boolean) => void] {
  const [isOpen, setOpen] = useState(() => keptPlace(name) === true)
  useKeepPlace(name, isOpen || undefined)
  return [isOpen, useCallback((next: boolean) => setOpen(next), [])]
}
