/** What a crash report may say when it leaves the page (`crash.ts` says the rules). Loaded with Sentry, on the person's yes. */
import {
  REDACTED_VALUE,
  SENSITIVE_HEADER_NAMES,
  isSensitiveKeyName,
  redactSensitiveHeadersInPlace,
  redactSensitiveKeysInPlace,
  redactUrlForLog,
} from '@nexgile/shared/utils/redaction'
export { crashBeforeSend } from '@/host/crash-filter'
import { SHELL_AREAS, SHELL_ROUTES, type ShellRouteDefinition } from '../shell/routes'
import { crashRouteOf, UNKNOWN_ROUTE, type CrashRoute } from './crash'

const MAX_DEPTH = 12
/** Built files keep their path: stack traces need it, and it holds no person's data. */
const BUILT_FILE = /^\/(?:assets\/|@vite\/|@fs\/|node_modules\/|src\/)|\.(?:js|mjs|cjs|css|map|wasm|json|png|svg|ico|woff2?|ttf|html)$/
const URL_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s"'<>`]+/g
const FRAGMENT_TOKEN = /#[^\s"'<>`]*\b(?:token|t)=[^\s"'<>`]*/gi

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
