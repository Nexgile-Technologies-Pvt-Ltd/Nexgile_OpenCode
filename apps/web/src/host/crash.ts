/**
 * The web host's crash reporter (WEB-01, on FND-03's `CrashReporter`).
 *
 * Reports go to Sentry only when the build set `NEXGILE_WEB_PUBLIC_SENTRY_DSN`; without it this
 * reporter never loads or starts `@sentry/react` and nothing leaves the page (the shared app's root
 * error boundary is `@sentry/react`'s, which sends nothing while Sentry is not started). With it, every event
 * passes the app's own filter (`crashBeforeSend`, which `mountApp` hands to `init`, and which holds
 * without that) and then `scrubWebEvent` (`crash-scrub.ts`), so no organisation slug, workspace id, invitation or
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
import { matchShellRoute } from '../shell/router'
import { SHELL_ROUTES, type ShellArea, type ShellRouteDefinition } from '../shell/routes'

/** The parts of `@sentry/react` the reporter uses (a test passes a fake). */
export interface SentryLike {
  init(options: SentryInitOptions): unknown
  captureException(error: unknown, hint?: { tags?: Record<string, string>; extra?: Record<string, unknown> }): unknown
  addBreadcrumb?(breadcrumb: CrashBreadcrumb): unknown
}

/** A step kept with the next event (WEB-09's file breadcrumbs): codes and counts only, never content. */
export interface CrashBreadcrumb {
  category: string
  message: string
  data?: Record<string, string | number>
}

/** Breadcrumbs kept until Sentry has started (the oldest go first). */
export const MAX_QUEUED_BREADCRUMBS = 30

export interface SentryInitOptions {
  dsn: string
  release: string
  environment: string
  sendDefaultPii: false
  beforeSend: (event: unknown) => unknown | null
  beforeBreadcrumb: (breadcrumb: unknown) => unknown | null
}

/** The person's answer to the crash report question, kept per browser (WEB-02). */
export type CrashConsent = 'granted' | 'denied' | 'unset'

/** Where this browser keeps the answer: a yes or no, no personal data. */
export const CRASH_CONSENT_KEY = 'nexgile.web.crashReporting.v1'

type ConsentStorage = Pick<Storage, 'getItem' | 'setItem'>

function pageStorage(): ConsentStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps this choice per browser (WEB-02); it has no preferences file
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** The stored answer; `unset` when there is none or the browser refuses storage. */
export function readCrashConsent(storage: ConsentStorage | null = pageStorage()): CrashConsent {
  try {
    const value = storage?.getItem(CRASH_CONSENT_KEY)
    return value === '"granted"' ? 'granted' : value === '"denied"' ? 'denied' : 'unset'
  } catch {
    return 'unset'
  }
}

/** Keeps the answer; false when the browser refused it (it then holds for this page only). */
export function writeCrashConsent(consent: 'granted' | 'denied', storage: ConsentStorage | null = pageStorage()): boolean {
  try {
    if (!storage) return false
    storage.setItem(CRASH_CONSENT_KEY, JSON.stringify(consent))
    return true
  } catch {
    return false
  }
}

export interface WebCrashReporterOptions {
  dsn?: string
  release?: string
  environment?: string
  loadSentry?: () => Promise<SentryLike>
  /** The page's address, read when an event is sent. */
  location?: () => Pick<Location, 'origin' | 'pathname'>
  routes?: readonly ShellRouteDefinition[]
  /** The person's answer (default: this browser's stored one); nothing loads or is sent until `granted`. */
  consent?: () => CrashConsent
}

export interface WebCrashReporter extends CrashReporter {
  /** Without a filter the events pass `crashBeforeSend`, the app's own: the shell need not load it for that. */
  init(options?: Partial<Parameters<CrashReporter['init']>[0]>): void
  /** Settles once Sentry has started (at once when there is no DSN). */
  readonly ready: Promise<void>
  readonly enabled: boolean
  /** The person has said yes to reports of crashes. */
  readonly isWanted: boolean
  /** From now on nothing is reported, whatever the person said: an installation of its own sends nothing home from a browser (CTL-10). */
  forbid(): void
  /**
   * The answer changed (Settings > App or the first-run question): starts Sentry on a yes. The
   * answer given here holds for this page even when the browser refused to store it.
   */
  consentChanged(answer?: 'granted' | 'denied'): void
  /** Keeps a breadcrumb for the next event (nothing is sent by it; dropped without a yes) */
  addBreadcrumb(breadcrumb: CrashBreadcrumb): void
}

export const UNKNOWN_ROUTE = '/:unknown'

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

const envValue = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

/** The version of the app that this browser has. */
export const releaseOfApp = (env = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env ?? {}): string => envValue(env.NEXGILE_WEB_PUBLIC_RELEASE) ?? 'dev'

export function createWebCrashReporter(options: WebCrashReporterOptions = {}): WebCrashReporter {
  const env = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env ?? {}
  const dsn = 'dsn' in options ? envValue(options.dsn) : envValue(env.NEXGILE_WEB_PUBLIC_SENTRY_DSN)
  const release = envValue(options.release) ?? releaseOfApp(env)
  const environment = envValue(options.environment) ?? envValue(env.MODE) ?? 'production'
  const loadSentry = options.loadSentry ?? (() => import('@sentry/react') as Promise<SentryLike>)
  const location = options.location ?? (() => window.location)
  const routes = options.routes ?? SHELL_ROUTES
  const stored = options.consent ?? (() => readCrashConsent())
  let answered: CrashConsent | null = null
  let isForbidden = false
  const consent = () => (isForbidden ? 'denied' : answered ?? stored())
  let initCalled = false

  let appFilter: ((event: unknown) => unknown | null) | null = null
  let sentry: SentryLike | null = null
  let starting: Promise<void> | null = null
  const queued: Array<[unknown, Parameters<SentryLike['captureException']>[1]]> = []
  const queuedCrumbs: CrashBreadcrumb[] = []
  let resolveReady: () => void = () => {}
  const ready = dsn ? new Promise<void>(resolve => { resolveReady = resolve }) : Promise.resolve()

  // Sentry loads only once the page asked for it (init) and the person said yes: before that,
  // nothing is loaded and nothing is sent
  const start = () => {
    if (!dsn || starting || !initCalled || consent() !== 'granted') return
    // The scrubber comes with Sentry, not with the first load of the page: without it nothing starts
    starting = Promise.all([loadSentry(), import('./crash-scrub')])
      .then(([module, { crashBeforeSend, scrubWebEvent }]) => {
        const scrub = (event: unknown) => {
          // A "no" given after Sentry started stops every later event
          if (consent() !== 'granted') return null
          const filtered = (appFilter ?? crashBeforeSend)(event)
          if (filtered === null || filtered === undefined) return null
          const { origin, pathname } = location()
          return scrubWebEvent(filtered, { origin, pathname, release, routes })
        }
        module.init({
          dsn,
          release,
          environment,
          sendDefaultPii: false,
          beforeSend: scrub,
          beforeBreadcrumb: crumb => crumb,
        })
        sentry = module
        for (const crumb of queuedCrumbs.splice(0)) module.addBreadcrumb?.(crumb)
        for (const [error, hint] of queued.splice(0)) module.captureException(error, hint)
      })
      .catch(error => {
        console.warn('[crash] Crash reports are off: the reporter did not load.', error)
      })
      .finally(() => resolveReady())
  }

  return {
    ready,
    get enabled() { return Boolean(dsn) && !isForbidden },
    get isWanted() { return consent() === 'granted' },
    forbid() {
      isForbidden = true
      queued.length = 0
      queuedCrumbs.length = 0
    },
    init({ beforeSend } = {}) {
      // `mountApp` calls this again after the shell did: keep one Sentry, use the newest filter
      if (beforeSend) appFilter = beforeSend
      initCalled = true
      start()
    },
    consentChanged(answer) {
      if (answer === 'granted' || answer === 'denied') answered = answer
      start()
    },
    addBreadcrumb(breadcrumb) {
      if (!dsn || consent() === 'denied') return
      if (sentry) {
        sentry.addBreadcrumb?.(breadcrumb)
        return
      }
      queuedCrumbs.push(breadcrumb)
      if (queuedCrumbs.length > MAX_QUEUED_BREADCRUMBS) queuedCrumbs.shift()
    },
    captureException(error, context) {
      if (!dsn || !starting || consent() !== 'granted') return
      const hint = context ? { tags: context.tags, extra: context.extra } : undefined
      if (sentry) sentry.captureException(error, hint)
      else if (queued.length < 20) queued.push([error, hint])
    },
  }
}
