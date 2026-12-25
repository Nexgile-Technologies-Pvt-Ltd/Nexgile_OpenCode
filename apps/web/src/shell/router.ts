/**
 * The web shell's router (WEB-01): a small path router, no dependency.
 *
 * The shell owns `location.pathname`; the shared app (packages/app-ui) owns the query string and
 * changes it with `history.pushState` (NavigationContext). So the shell re-renders only when the
 * path changes: a query-only change, the shared app's own history entries and the Back button
 * through them never re-mount the page.
 */
import { useMemo, useSyncExternalStore } from 'react'
import { SHELL_ROUTES, type ShellRouteDefinition, type ShellRouteName } from './routes'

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

/** The params of `pathname` for `pattern`, or null when it does not match. */
export function matchPattern(pattern: RoutePattern, pathname: string): Record<string, string> | null {
  const want = segments(pattern)
  const have = segments(pathname)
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
  for (const route of routes) {
    const params = matchPattern(route.pattern, pathname)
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

/** The current path, normalised (the same string while only the query changes). */
export function currentPath(): string {
  return normalisePath(window.location.pathname)
}

/**
 * Moves to `path` (a path with an optional query and fragment) without reloading the page. Moving to the address already
 * shown, such as with the second click of a double click, adds no entry: Back would otherwise seem to do nothing.
 */
export function navigateShell(path: string, opts: { replace?: boolean } = {}): void {
  const { pathname, search, hash } = window.location
  if (opts.replace || path === `${pathname}${search}${hash}`) window.history.replaceState(window.history.state, '', path)
  else window.history.pushState(null, '', path)
  window.dispatchEvent(new Event(PATH_CHANGE))
}

/** The current path; re-renders when the path changes, not when only the query does. */
export function useShellPath(): string {
  return useSyncExternalStore(subscribe, currentPath, () => '/')
}

const currentSearch = () => window.location.search

/**
 * The current query (`?chat=…`), re-rendering when a move changes it: a link to the page already open with another
 * query (EDT-1.2's link to the document shown, with `?chat=`) moves nothing else.
 */
export function useShellSearch(): string {
  return useSyncExternalStore(subscribe, currentSearch, () => '')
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
  return useSyncExternalStore(subscribeHash, currentHash, () => '')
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
