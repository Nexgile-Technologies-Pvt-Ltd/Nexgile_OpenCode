/**
 * The web shell's router (WEB-01): a small path router, no dependency.
 *
 * The shell owns `location.pathname`; the shared app (packages/app-ui) owns the query string and
 * changes it with `history.pushState` (NavigationContext). So the shell re-renders only when the
 * path changes: a query-only change, the shared app's own history entries and the Back button
 * through them never re-mount the page.
 */
import { isLeavingOnPurpose } from '@nexgile/app-ui/shared/page-leave'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { SHELL_ROUTES, type ShellRouteDefinition, type ShellRouteName } from './routes'
import { noteWayBack } from './way-back'

/** A route pattern: `/o/:orgSlug/agents`, `/account/:tab`, `/o/:orgSlug/specs/*`. */
export type RoutePattern = string

export interface MatchedRoute<Name extends string = string> {
  name: Name
  pattern: RoutePattern
  params: Record<string, string>
}

export interface RouteDefinition<Name extends string = string> {
  name: Name
  pattern: RoutePattern
}

/** `/a/b/` → `/a/b`; `''` → `/`. The root stays `/`. */
export function normalisePath(pathname: string): string {
  const path = pathname.split(/[?#]/, 1)[0] || '/'
  const withSlash = path.startsWith('/') ? path : `/${path}`
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, '') || '/' : withSlash
}

/** The path's segments: none for `/`; an empty one for `//` (which no pattern matches). */
function segments(path: string): string[] {
  const normal = normalisePath(path)
  return normal === '/' ? [] : normal.split('/').slice(1)
}

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/** The patterns are the same all the time, and each link of a page is held against all of them. */
const ofPattern = new Map<RoutePattern, readonly string[]>()

function segmentsOf(pattern: RoutePattern): readonly string[] {
  const known = ofPattern.get(pattern)
  if (known) return known
  const parts = segments(pattern)
  ofPattern.set(pattern, parts)
  return parts
}

/** The params of `pathname` for `pattern`, or null when it does not match. */
export function matchPattern(pattern: RoutePattern, pathname: string): Record<string, string> | null {
  return matchSegments(segmentsOf(pattern), segments(pathname))
}

function matchSegments(want: readonly string[], have: readonly string[]): Record<string, string> | null {
  const params: Record<string, string> = {}
  for (let index = 0; index < want.length; index += 1) {
    const part = want[index]!
    if (part === '*') {
      const rest = have.slice(index).map(decode)
      if (rest.some(item => item === null)) return null
      params['*'] = rest.join('/')
      return params
    }
    const value = have[index]
    if (value === undefined || value === '') return null
    if (part.startsWith(':')) {
      const decoded = decode(value)
      if (decoded === null || decoded === '') return null
      params[part.slice(1)] = decoded
    } else if (part !== value) {
      return null
    }
  }
  return have.length === want.length ? params : null
}

/** The first route whose pattern matches `pathname`, in table order, or null. */
export function matchRoute<Name extends string>(routes: readonly RouteDefinition<Name>[], pathname: string): MatchedRoute<Name> | null {
  const have = segments(pathname)
  for (const route of routes) {
    const params = matchSegments(segmentsOf(route.pattern), have)
    if (params) return { name: route.name, pattern: route.pattern, params }
  }
  return null
}

// ---------------------------------------------------------------------------
// Location: the path, and a change of it
// ---------------------------------------------------------------------------

const PATH_CHANGE = 'nexgile:shell-path'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange)
  window.addEventListener(PATH_CHANGE, onChange)
  return () => {
    window.removeEventListener('popstate', onChange)
    window.removeEventListener(PATH_CHANGE, onChange)
  }
}

/** Canonicalise old chat bookmarks before mounting the shell or binding its host. */
export function canonicalChatUrl(url: string) {
  return url.replace(/^(\/o\/[^/?#]+\/agents)\/start\/?(?=[?#]|$)/, '$1/open')
}

function replaceOldBookmark() {
  const { pathname, search, hash } = window.location
  const url = pathname + search + hash
  const next = canonicalChatUrl(url)
  if (url !== next) window.history.replaceState(window.history.state, '', next)
}
if (typeof window !== 'undefined' && window.location?.pathname) {
  replaceOldBookmark()
  window.addEventListener('popstate', replaceOldBookmark)
}

/** Tells of each move of the shell, also of one that changes only the query. The end of it is given back. */
export const onEveryMove = subscribe

/** The current path, normalised (the same string while only the query changes). */
export function currentPath(): string {
  return normalisePath(window.location.pathname)
}

/**
 * Moves to `path` (a path with an optional query and fragment) without reloading the page. Moving to the address already
 * shown, such as with the second click of a double click, adds no entry: Back would otherwise seem to do nothing. A page
 * with words that are not stored yet is asked first (`guardLeaving`). `state` is what the new entry of the history keeps.
 * `asked`: the person has said already what becomes of these words, so the page does not ask again. `byLink`: the person pressed a way to
 * another page; without it the page goes on by itself, such as a form that was sent.
 * `isGone`: what this page showed is not there any more, such as after the person deleted it, so Back must not lead to it. Its entry becomes
 * `path`; whoever came from `path` is back there, with the choices and the place that they had in it. A function says of an address with the
 * path of `path` whether it is that page with a choice, where a query can also name another page, as a folder of Knowledge.
 */
export function navigateShell(path: string, opts: MoveOptions = {}): void {
  path = canonicalChatUrl(path)
  // Who was asked has let go of the words: they do not come back
  const isAsked = opts.asked === true || asking !== null
  const go = () => move(path, isAsked ? { ...opts, byLink: false } : opts)
  if (opts.asked || pageAt(path) === currentPage()) go()
  else leaving(go, { to: path, byLink: opts.byLink === true })
}

/** Grows with each page that the person comes to. With the same number they have not left the page; another query is the same page. */
let visits = 0
export const visitNow = (): number => visits

/**
 * For what leads on when an answer comes, such as to what was made or back to the list after a deletion. Called at the press, it gives a `navigateShell` that
 * works only on the page of the press: whoever has gone on to another page by then stays there. Another query is the same page. Whoever left and came back has
 * begun anew there, perhaps with the next one, and is led on only from what is gone.
 */
export function wayFromHere(): typeof navigateShell {
  const [from, visit] = [currentPath(), visits]
  return (path, opts) => {
    if (currentPath() === from && (visits === visit || isFromGone(from, path, opts))) navigateShell(path, opts)
  }
}
/** What was deleted leads to its list, which says so itself or stands above it in the address. */
const isFromGone = (from: string, path: string, opts?: MoveOptions): boolean => Boolean(opts?.isGone) || from.startsWith(`${normalisePath(path)}/`)

// One workspace host per document. The first page and the two sibling products can share its
// shell, but switching accounts, organisations or workspace hosts cannot.
let appPath: string | undefined
let openingPath: string | undefined
let lastWorkspaceUrl: string | undefined

// Retain the guarded page even while its list request or connection is in flight.
// Only bindAppDocument commits the document to a host and requires full reloads.
export function trackWorkspaceEntry(path: string): () => void {
  openingPath = path
  workspaceVisibility.rememberLocation()
  return () => {
    if (openingPath === path) openingPath = undefined
  }
}

export function sharesWorkspaceDocument(workspace: string, path: string): boolean {
  const match = /^(\/o\/[^/]+)\/agents\/(?:open|w\/[^/]+)$/.exec(workspace)
  if (!match || !path.startsWith(match[1] + '/')) return false
  return /^(?:home|specs|studio)(?:\/|$)/.test(path.slice(match[1]!.length + 1))
}

export function retainedWorkspacePath(path: string): string | undefined {
  const workspace = appPath ?? openingPath
  return workspace && sharesWorkspaceDocument(workspace, path) ? workspace : undefined
}

export function workspaceReturnUrl(): string | undefined {
  return retainedWorkspacePath(currentPath()) ? lastWorkspaceUrl : undefined
}

export const workspaceVisibility = {
  subscribe,
  isActive() {
    const workspace = appPath ?? openingPath
    return !workspace || currentPath() === workspace
  },
  rememberLocation() {
    if (currentPath() === (appPath ?? openingPath)) lastWorkspaceUrl = window.location.pathname + window.location.search
  },
}

// A pending redirect or mount must never read or replace another product's URL.
export function whenWorkspaceActive(signal: AbortSignal): Promise<void> {
  if (signal.aborted || workspaceVisibility.isActive()) return Promise.resolve()
  return new Promise(resolve => {
    const finish = () => {
      unsubscribe()
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const unsubscribe = subscribe(() => {
      if (workspaceVisibility.isActive()) finish()
    })
    signal.addEventListener('abort', finish, { once: true })
  })
}

export function bindAppDocument(): void {
  appPath = currentPath()
  workspaceVisibility.rememberLocation()
}

interface MoveOptions {
  replace?: boolean
  state?: Record<string, unknown>
  asked?: boolean
  byLink?: boolean
  isGone?: boolean | ((before: string) => boolean)
}

/**
 * Whether the entry before this one is the page `path`: with the same address, or with choices of its own when this one is another page. An
 * entry made here keeps the address of the one before. Beside a list with an open sheet may stand what is gone.
 */
const isBefore = (path: string, isChoice: true | ((before: string) => boolean)): boolean => {
  const from = (window.history.state as { cameFrom?: unknown } | null)?.cameFrom
  if (typeof from !== 'string' || /[?&]sheet=/.test(from)) return false
  return from === path || (normalisePath(from) === normalisePath(path) && normalisePath(path) !== currentPath() && (isChoice === true || isChoice(from)))
}
/** A browser that has no entry before (it forgot the history of the tab) says nothing at all. */
const BACK_WITHIN_MS = 1_000

/** Back to the page that this one was opened from. The entry of this one says the same address from now on, for Forward. */
function goBackTo(path: string): void {
  drawn = null
  window.history.replaceState(window.history.state, '', path)
  const late = setTimeout(() => {
    visits += 1
    drawn = currentPath()
    window.dispatchEvent(new Event(PATH_CHANGE))
  }, BACK_WITHIN_MS)
  window.addEventListener('popstate', () => clearTimeout(late), { once: true })
  window.history.back()
}

function move(path: string, opts: MoveOptions): void {
  const { pathname, search, hash } = window.location
  const next = normalisePath(path)
  const here = normalisePath(pathname)
  if (opts.byLink && next !== here) tellLeaving(here)
  noteWayBack(`${pathname}${search}`, path)
  if (appPath && next !== appPath && !sharesWorkspaceDocument(appPath, next)) {
    const target = new URL(path, window.location.href)
    if (target.origin !== window.location.origin) throw new Error('Expected a same-origin shell route')
    if (opts.replace) window.location.replace(target.href)
    else window.location.assign(target.href)
    return
  }
  workspaceVisibility.rememberLocation()
  if (opts.isGone && isBefore(path, opts.isGone)) return goBackTo(path)
  if (opts.replace || opts.isGone || path === `${pathname}${search}${hash}`) window.history.replaceState(window.history.state, '', path)
  else {
    places?.leave()
    window.history.pushState({ ...opts.state, cameFrom: `${pathname}${search}` }, '', path)
    places?.arrive(false)
  }
  if (next !== here) visits += 1
  drawn = next
  window.dispatchEvent(new Event(PATH_CHANGE))
  if (opts.byLink && next === here) for (const tell of [...onLinks]) tell()
}

const onLinks = new Set<() => void>()
/**
 * Tells of each link that the person followed to the page that they are on, such as a notice about a comment of the document in front of them.
 * Only the query of the address is another one then, and not even that where they follow the same link again: the page is not drawn anew, and
 * goes itself to what the address names. The end of it is given back.
 */
export function onLinkWithin(tell: () => void): () => void {
  onLinks.add(tell)
  return () => onLinks.delete(tell)
}

type OnLeaving = (page: string) => void
const onLeaving = new Set<OnLeaving>()
/** The page that is drawn; when Back is heard of, the address is the next one already. Null: the person was asked, and has let go of its words. */
let drawn: string | null = typeof window === 'undefined' ? null : normalisePath(window.location?.pathname ?? '/')
const tellLeaving = (page: string): void => { for (const tell of [...onLeaving]) tell(page) }
/** Tells of a page that the person leaves by a link, by Back or by Forward, while it is still drawn. The end of it is given back. */
export function onLeavingPage(tell: OnLeaving): () => void {
  onLeaving.add(tell)
  return () => onLeaving.delete(tell)
}

/** Who keeps the place in the lists of a page for "back" (`kept-place.ts`). It is told before anything of the page is drawn anew. */
export interface Places {
  /** What is drawn is still the page of the entry of the history that the person leaves. */
  leave(): void
  /** `isBack`: by "back" or "forward", to an entry that was there before. */
  arrive(isBack: boolean): void
  /** "Back" was taken back, because the page asks first: the same page has another entry of the history now. */
  stay(): void
}
let places: Places | null = null
export function keepPlaces(keeper: Places): () => void {
  places = keeper
  return () => {
    if (places === keeper) places = null
  }
}

// ---------------------------------------------------------------------------
// Leaving a page with words that are not stored yet
// ---------------------------------------------------------------------------

/**
 * `go` leaves without asking again; who does not call it stays. `signsOut`: what this browser keeps of the person goes too. `to`: where it
 * goes, when that is known. `byLink`: by a link, Back or Forward; else the page goes on by itself.
 */
type Ask = (go: () => void, signsOut: boolean, to: string | undefined, byLink: boolean) => void
let asking: Ask | null = null
/** The parts of the query that the page which asks has named: with another value of one of them it is another page. */
let named: readonly string[] = []
const pageAt = (address: string): string => {
  const query = new URLSearchParams(/\?([^#]*)/.exec(address)?.[1])
  return [normalisePath(address), ...named.map((name) => query.get(name) ?? '')].join('\n')
}
const currentPage = () => pageAt(`${window.location.pathname}${window.location.search}`)
let onBack: ((event: PopStateEvent) => void) | null = null
// A window calls the listeners of `popstate` in the order in which they came, also those that ask to be first. This one comes with the module.
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (event) => {
    places?.leave()
    onBack?.(event)
    if (event.cancelBubble) {
      places?.stay()
      return
    }
    if (appPath && currentPath() !== appPath && !retainedWorkspacePath(currentPath())) {
      event.stopImmediatePropagation()
      window.location.reload()
      return
    }
    if (drawn !== null && drawn !== currentPath()) tellLeaving(drawn)
    if (drawn !== currentPath()) visits += 1
    drawn = currentPath()
    workspaceVisibility.rememberLocation()
    places?.arrive(true)
  })
}

const askFirst = (ask: Ask, go: () => void, signsOut: boolean, to?: string, byLink = false): void => ask(() => {
  stopAsking(ask)
  go()
}, signsOut, to, byLink)
const stopAsking = (ask: Ask): void => {
  if (asking === ask) [asking, named] = [null, []]
}

/** Whether the page that is open would ask before it is left. */
export const asksFirst = (): boolean => asking !== null

/** Does something that takes the page away, after the page was asked. */
export function leaving(go: () => void, { signsOut = false, to, byLink = false }: { signsOut?: boolean; to?: string; byLink?: boolean } = {}): void {
  if (asking) askFirst(asking, go, signsOut, to, byLink)
  else go()
}

/**
 * From now on `ask` is called before the page is left by a link or by Back, and the browser asks when the tab closes (STU-6). Another
 * query of the same page is no leaving, unless the page has named that part of the query in `inQuery` because what is open depends on it.
 * The answer ends it. One page asks at a time.
 */
export function guardLeaving(ask: Ask, inQuery: readonly string[] = []): () => void {
  asking = ask
  named = inQuery
  const page = currentPage()
  let { href } = window.location
  let { state } = window.history
  const onTab = (event: BeforeUnloadEvent) => {
    // Not when the app itself sends the page away, such as to sign-in after the session ended
    if (asking === ask && !isLeavingOnPurpose()) event.preventDefault()
  }
  const onMove = () => {
    if (currentPage() === page) [href, state] = [window.location.href, window.history.state]
  }
  /** Back and Forward have moved before a page hears of it. The address of the page goes on top again, and from there Back leads on. */
  const back = (event: PopStateEvent) => {
    if (asking !== ask || currentPage() === page) return onMove()
    event.stopImmediatePropagation()
    const to = window.location.href
    window.history.pushState(state, '', href)
    askFirst(ask, () => {
      drawn = null
      window.history.back()
    }, false, to, true)
  }
  window.addEventListener('beforeunload', onTab)
  window.addEventListener(PATH_CHANGE, onMove)
  onBack = back
  return () => {
    stopAsking(ask)
    window.removeEventListener('beforeunload', onTab)
    window.removeEventListener(PATH_CHANGE, onMove)
    if (onBack === back) onBack = null
  }
}

// The three hooks below give React a new function each time. With the same one, React 18 forgets what it was told last when the component also sets a state while it
// renders (the hook is then run twice, and the second time nothing seems to have changed): Back to the address before was then taken for no change at all.

/** The current path; re-renders when the path changes, not when only the query does. */
export function useShellPath(): string {
  return useSyncExternalStore(subscribe, () => currentPath(), () => '/')
}

/**
 * `wayFromHere` for a page that is told by a part of its own, such as a dialog, that something was made or deleted: the press is further down then, and the
 * page of the press is the one that this was drawn for.
 */
export function useWayFromHere(): typeof navigateShell {
  const from = useShellPath()
  const visit = useSyncExternalStore(subscribe, () => visitNow(), () => 0)
  return useCallback((path: string, opts?: MoveOptions) => {
    if (currentPath() === from && (visits === visit || isFromGone(from, path, opts))) navigateShell(path, opts)
  }, [from, visit])
}

const currentSearch = () => window.location.search

/** The address of the page with its question, to come back to. */
export const addressNow = (): string => `${window.location.pathname}${window.location.search}`

/**
 * The current query (`?chat=…`), re-rendering when a move changes it: a link to the page already open with another
 * query (EDT-1.2's link to the document shown, with `?chat=`) moves nothing else.
 */
export function useShellSearch(): string {
  return useSyncExternalStore(subscribe, () => currentSearch(), () => '')
}

const currentHash = () => window.location.hash

function subscribeHash(onChange: () => void): () => void {
  const stop = subscribe(onChange)
  window.addEventListener('hashchange', onChange)
  return () => {
    stop()
    window.removeEventListener('hashchange', onChange)
  }
}

/** The current fragment (`#L5-L9`), re-rendering when it changes. */
export function useShellHash(): string {
  return useSyncExternalStore(subscribeHash, () => currentHash(), () => '')
}

// ---------------------------------------------------------------------------
// The shell's routes
// ---------------------------------------------------------------------------

/** A path no route matches: the not-found page. */
export interface NotFoundRoute { name: 'notFound'; pattern: null; params: Record<string, never>; path: string }

/** A route of the shell's table (`./routes.tsx`), or the not-found page. */
export type ShellRoute = MatchedRoute<ShellRouteName> | NotFoundRoute

/** The shell route for `pathname` (the not-found route when nothing matches). */
export function matchShellRoute(pathname: string, routes: readonly ShellRouteDefinition[] = SHELL_ROUTES): ShellRoute {
  return matchRoute(routes, pathname) ?? { name: 'notFound', pattern: null, params: {}, path: normalisePath(pathname) }
}

/** The shell route for the current path; re-renders only when the path changes. */
export function useShellRoute(routes: readonly ShellRouteDefinition[] = SHELL_ROUTES): ShellRoute {
  const path = useShellPath()
  return useMemo(() => matchShellRoute(path, routes), [routes, path])
}
