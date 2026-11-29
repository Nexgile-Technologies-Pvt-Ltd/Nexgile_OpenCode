/**
 * The web host's crash reporter (WEB-01, on FND-03's `CrashReporter`).
 *
 * Reports go to Sentry only when the build set `NEXGILE_WEB_PUBLIC_SENTRY_DSN`; without it this
 * reporter never loads or starts `@sentry/react` and nothing leaves the page (the shared app's root
 * error boundary is `@sentry/react`'s, which sends nothing while Sentry is not started). With it, every event
 * passes the app's own filter (`crashBeforeSend`, which `mountApp` and the shell entry hand to
 * `init`) and then `scrubWebEvent`, so no organisation slug, workspace id, invitation or
 * unsubscribe token, credential header or person's details leave the browser:
 *
 * - no `user`, `sendDefaultPii: false`; request cookies removed;
 * - every header whose name looks credential-bearing (`isSensitiveKeyName`: token, key, auth,
 *   cookie, …, so `X-CSRF-Token` too) is removed, the shared header list redacted first;
 * - every URL is cut to origin and path with query values replaced and the fragment dropped
 *   (`redactUrlForLog`), and a page path of this app becomes its route pattern
 *   (`/o/:orgSlug/agents/w/:workspaceId`); the current path's values are replaced wherever they
 *   appear;
 * - three tags on every event: `route` (the pattern), `area` (the route's, unless the caller
 *   named one) and `release` (`NEXGILE_WEB_PUBLIC_RELEASE`, `dev` when unset).
 */
import type { CrashReporter } from '@/host/types'
import {
  REDACTED_VALUE,
  SENSITIVE_HEADER_NAMES,
  isSensitiveKeyName,
  redactSensitiveHeadersInPlace,
  redactSensitiveKeysInPlace,
  redactUrlForLog,
} from '@nexgile/shared/utils/redaction'
import { matchShellRoute } from '../shell/router'
import { SHELL_AREAS, SHELL_ROUTES, type ShellArea, type ShellRouteDefinition } from '../shell/routes'

/** The parts of `@sentry/react` the reporter uses (a test passes a fake). */
export interface SentryLike {
  init(options: SentryInitOptions): unknown
  captureException(error: unknown, hint?: { tags?: Record<string, string>; extra?: Record<string, unknown> }): unknown
}

export interface SentryInitOptions {
  dsn: string
  release: string
  environment: string
  sendDefaultPii: false
  beforeSend: (event: unknown) => unknown | null
  beforeBreadcrumb: (breadcrumb: unknown) => unknown | null
}

export interface WebCrashReporterOptions {
  dsn?: string
  release?: string
  environment?: string
  loadSentry?: () => Promise<SentryLike>
  /** The page's address, read when an event is sent. */
  location?: () => Pick<Location, 'origin' | 'pathname'>
  routes?: readonly ShellRouteDefinition[]
}

export interface WebCrashReporter extends CrashReporter {
  /** Settles once Sentry has started (at once when there is no DSN). */
  readonly ready: Promise<void>
  readonly enabled: boolean
}

const UNKNOWN_ROUTE = '/:unknown'
const MAX_DEPTH = 12
/** Built files keep their path: stack traces need it, and it holds no person's data. */
const BUILT_FILE = /^\/(?:assets\/|@vite\/|@fs\/|node_modules\/|src\/)|\.(?:js|mjs|cjs|css|map|wasm|json|png|svg|ico|woff2?|ttf|html)$/
const URL_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s"'<>`]+/g
const FRAGMENT_TOKEN = /#[^\s"'<>`]*\btoken=[^\s"'<>`]*/gi

export interface CrashRoute {
  pattern: string
  area: ShellArea
  params: Record<string, string>
}

/** The route pattern and area of a page path; `/:unknown` (area `shell`) for a path no route matches. */
export function crashRouteOf(pathname: string, routes: readonly ShellRouteDefinition[] = SHELL_ROUTES): CrashRoute {
  const matched = matchShellRoute(pathname, routes)
  if (matched.name === 'notFound') return { pattern: UNKNOWN_ROUTE, area: 'shell', params: {} }
  const area = routes.find(route => route.name === matched.name)?.area ?? 'shell'
  return { pattern: matched.pattern, area, params: matched.params }
}

function redactedQuery(search: string): string {
  const names = [...new Set(new URLSearchParams(search).keys())]
  return names.length > 0 ? `?${names.map(name => `${name}=${REDACTED_VALUE}`).join('&')}` : ''
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A path of this app as it may leave the page: its route pattern, unless it is a built file. */
function reportablePath(pathname: string, routes: readonly ShellRouteDefinition[]): string {
  if (BUILT_FILE.test(pathname)) return pathname
  const { pattern } = crashRouteOf(pathname, routes)
  if (pattern !== UNKNOWN_ROUTE) return pattern
  // The platform's paths (`/api/v1/orgs/<id>/…`) hold ids: only which service is named
  const service = /^\/(api|mcp)(?:[/?#]|$)/.exec(pathname)?.[1]
  return service ? `/${service}/:rest` : UNKNOWN_ROUTE
}

function reportableUrl(raw: string, origin: string, routes: readonly ShellRouteDefinition[]): string {
  // Trailing punctuation of a sentence is not part of the address
  const trailing = /[).,;:!?\]]+$/.exec(raw)?.[0] ?? ''
  const url = trailing ? raw.slice(0, -trailing.length) : raw
  const redacted = redactUrlForLog(url)
  if (redacted === '[unparseable-url]') return redacted + trailing
  const parsed = new URL(redacted)
  if (parsed.origin !== origin) return redacted + trailing
  const query = redacted.slice(parsed.origin.length + parsed.pathname.length)
  return `${parsed.origin}${reportablePath(parsed.pathname, routes)}${query}${trailing}`
}

interface ScrubContext {
  origin: string
  route: CrashRoute
  pathname: string
  routes: readonly ShellRouteDefinition[]
  /** The current path's values (slug, id, token), longest first. */
  values: Array<[value: string, name: string]>
}

function scrubText(text: string, context: ScrubContext): string {
  let out = text.replace(URL_IN_TEXT, url => reportableUrl(url, context.origin, context.routes))
  out = out.replace(FRAGMENT_TOKEN, '')
  // A bare page path (navigation breadcrumbs: `from`, `to`): the pattern, query values replaced
  const bare = /^(\/[^\s?#]*)(\?[^\s#]*)?(#\S*)?$/.exec(out)
  if (bare && !BUILT_FILE.test(bare[1]!)) out = `${reportablePath(bare[1]!, context.routes)}${redactedQuery(bare[2] ?? '')}`
  if (context.pathname !== '/' && out.includes(context.pathname)) {
    out = out.split(context.pathname).join(context.route.pattern)
  }
  for (const [value, name] of context.values) {
    out = out.replace(new RegExp(escapeRegExp(value), 'g'), `:${name}`)
  }
  return out
}

function scrubValue(value: unknown, context: ScrubContext, depth: number, ancestors: WeakSet<object>): unknown {
  if (typeof value === 'string') return scrubText(value, context)
  if (value === null || typeof value !== 'object') return value
  if (depth >= MAX_DEPTH) return '[MaxDepth]'
  if (ancestors.has(value)) return '[Circular]'
  ancestors.add(value)
  try {
    if (Array.isArray(value)) return value.map(item => scrubValue(item, context, depth + 1, ancestors))
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) out[key] = scrubValue(item, context, depth + 1, ancestors)
    return out
  } finally {
    ancestors.delete(value)
  }
}

const SENSITIVE_HEADERS = new Set<string>(SENSITIVE_HEADER_NAMES)

function dropSensitiveHeaders(headers: unknown): void {
  if (!headers || typeof headers !== 'object') return
  const record = headers as Record<string, unknown>
  redactSensitiveHeadersInPlace(record)
  for (const name of Object.keys(record)) {
    if (isSensitiveKeyName(name) || SENSITIVE_HEADERS.has(name.toLowerCase()) || record[name] === REDACTED_VALUE) delete record[name]
  }
}

interface WebEventShape {
  user?: unknown
  request?: { headers?: unknown; cookies?: unknown; data?: unknown }
  breadcrumbs?: Array<{ data?: Record<string, unknown> }>
  extra?: Record<string, unknown>
  tags?: Record<string, unknown>
  contexts?: Record<string, unknown>
}

export interface ScrubOptions {
  origin: string
  pathname: string
  release: string
  routes?: readonly ShellRouteDefinition[]
}

/** The event as it may leave the page (see the file comment). Returns a copy. */
export function scrubWebEvent(input: unknown, options: ScrubOptions): unknown {
  if (!input || typeof input !== 'object') return input
  const routes = options.routes ?? SHELL_ROUTES
  const route = crashRouteOf(options.pathname, routes)
  const values = Object.entries(route.params)
    .filter(([, value]) => value.length >= 3)
    .map(([name, value]) => [value, name === '*' ? 'rest' : name] as [string, string])
    .sort((a, b) => b[0].length - a[0].length)
  const event = JSON.parse(JSON.stringify(input)) as WebEventShape
  delete event.user
  if (event.request) {
    delete event.request.cookies
    dropSensitiveHeaders(event.request.headers)
  }
  for (const crumb of event.breadcrumbs ?? []) {
    if (crumb.data) {
      dropSensitiveHeaders((crumb.data as { headers?: unknown }).headers)
      redactSensitiveKeysInPlace(crumb.data)
    }
  }
  if (event.extra) redactSensitiveKeysInPlace(event.extra)
  const context: ScrubContext = { origin: options.origin, route, pathname: options.pathname.replace(/\/+$/, '') || '/', routes, values }
  const scrubbed = scrubValue(event, context, 0, new WeakSet()) as WebEventShape
  const callerArea = scrubbed.tags?.area
  scrubbed.tags = {
    ...scrubbed.tags,
    route: route.pattern,
    area: typeof callerArea === 'string' && (SHELL_AREAS as readonly string[]).includes(callerArea) ? callerArea : route.area,
    release: options.release,
  }
  return scrubbed
}

const envValue = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

export function createWebCrashReporter(options: WebCrashReporterOptions = {}): WebCrashReporter {
  const env = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env ?? {}
  const dsn = 'dsn' in options ? envValue(options.dsn) : envValue(env.NEXGILE_WEB_PUBLIC_SENTRY_DSN)
  const release = envValue(options.release) ?? envValue(env.NEXGILE_WEB_PUBLIC_RELEASE) ?? 'dev'
  const environment = envValue(options.environment) ?? envValue(env.MODE) ?? 'production'
  const loadSentry = options.loadSentry ?? (() => import('@sentry/react') as Promise<SentryLike>)
  const location = options.location ?? (() => window.location)
  const routes = options.routes ?? SHELL_ROUTES

  let appFilter: (event: unknown) => unknown | null = event => event
  let sentry: SentryLike | null = null
  let starting: Promise<void> | null = null
  const queued: Array<[unknown, Parameters<SentryLike['captureException']>[1]]> = []
  let resolveReady: () => void = () => {}
  const ready = dsn ? new Promise<void>(resolve => { resolveReady = resolve }) : Promise.resolve()

  const scrub = (event: unknown) => {
    const filtered = appFilter(event)
    if (filtered === null || filtered === undefined) return null
    const { origin, pathname } = location()
    return scrubWebEvent(filtered, { origin, pathname, release, routes })
  }

  return {
    ready,
    enabled: Boolean(dsn),
    init({ beforeSend }) {
      // `mountApp` calls this again after the shell did: keep one Sentry, use the newest filter
      appFilter = beforeSend
      if (!dsn || starting) return
      starting = loadSentry()
        .then(module => {
          module.init({
            dsn,
            release,
            environment,
            sendDefaultPii: false,
            beforeSend: scrub,
            beforeBreadcrumb: crumb => crumb,
          })
          sentry = module
          for (const [error, hint] of queued.splice(0)) module.captureException(error, hint)
        })
        .catch(error => {
          console.warn('[crash] Crash reports are off: the reporter did not load.', error)
        })
        .finally(() => resolveReady())
    },
    captureException(error, context) {
      if (!dsn || !starting) return
      const hint = context ? { tags: context.tags, extra: context.extra } : undefined
      if (sentry) sentry.captureException(error, hint)
      else if (queued.length < 20) queued.push([error, hint])
    },
  }
}
