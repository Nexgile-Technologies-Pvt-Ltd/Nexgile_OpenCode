/**
 * Page health (BRW-06): how many console errors, uncaught page errors and failed requests one of the
 * browser's sessions saw, and which requests the site rules blocked, as one line of model-facing text.
 *
 * The main process keeps one tally per browser (`BrowserInstance.pageHealth`), fed by the same
 * issues the Browser panel's list gets (`browser-diagnostics.ts`), and every agent browser result
 * that reaches a page ends with `formatPageHealth`, then the tally starts again: the line covers
 * everything since the previous result.
 *
 * What counts:
 * - a console line at level `error` (`kind: "console"`); warnings do not;
 * - an uncaught exception (`kind: "page-error"`);
 * - a failed request (`kind: "request"`: a status of 400 or more, or a network failure), once per
 *   request: Chrome's "Failed to load resource" line for it is that request, never a console error
 *   as well;
 * - a request the site rules refused (`kind: "blocked"`), counted apart and never as a failed
 *   request.
 *
 * What the session did itself is listed, never counted: a failed response its own mock gave, or a
 * request that failed because it was offline, keeps its words with `(mocked)` or `(offline)` after
 * its outcome, as `GET /api/items 500 (mocked)`, among the requests "not counted".
 *
 * What does not count: the request a browser window makes on its own for a page's icon
 * (`isBrowserFaviconRequest`); the panel's issues list still shows it.
 *
 * Page speed: the same line gains one sentence per page whose Web Vitals (LCP, CLS, INP, measured in
 * the page) are not good, once per page load when a metric first leaves "good" and again only when
 * its rating changes (`PageSpeedTally`). All good prints nothing.
 *
 * Ported from the Nexgile Coding Agent (`src/shared/browserPageHealth.ts`), so the line reads the
 * same in both apps. Model-facing text, English, like the other browser result lines.
 */

import { diagnosticKind, requestOutcome, type BrowserDiagnosticFacts } from './browser-diagnostics'

/** The words a line starts with in a browser result. */
export const PAGE_HEALTH_LABEL = 'Page health since the last step'

/** Requests named in a line, at most, per list; the rest are `and N more`. */
export const PAGE_HEALTH_REQUESTS_LISTED = 5

/** Characters of one URL in the line. */
export const PAGE_HEALTH_URL_CHARS = 120

/** Characters of the whole line, at most. */
export const PAGE_HEALTH_MAX_CHARS = 600

/** Requests a tally remembers by name; more are counted only. */
const REQUESTS_KEPT = 50

/** A failed request, as a line names it. */
export interface PageHealthRequest {
  method?: string
  url: string
  /** The HTTP status of a response of 400 or more. */
  status?: number
  /** The network error of a request that got no response: `net::ERR_CONNECTION_REFUSED`. */
  failure?: string
  /** The page that made it: a URL on its origin is named by path and query. */
  pageUrl?: string
  /** The session's own doing: its mock answered it, or it failed offline. */
  answeredBy?: 'mock' | 'offline'
}

/** A request the site rules refused. */
export interface PageHealthBlocked {
  url: string
  pageUrl?: string
}

/** What a line reports. Counts may exceed the lists, which keep the first requests. */
export interface PageHealthSummary {
  consoleErrors: number
  pageErrors: number
  failedRequests: number
  failed: PageHealthRequest[]
  blockedRequests: number
  blocked: PageHealthBlocked[]
  /** Failed requests the session caused itself (its mock, offline): listed, never counted. */
  answeredRequests?: number
  answered?: PageHealthRequest[]
}

export function emptyPageHealth(): PageHealthSummary {
  return {
    consoleErrors: 0,
    pageErrors: 0,
    failedRequests: 0,
    failed: [],
    blockedRequests: 0,
    blocked: [],
    answeredRequests: 0,
    answered: [],
  }
}

/** Whether there is nothing to report. */
export function isPageHealthClean(summary: PageHealthSummary): boolean {
  return (
    summary.consoleErrors === 0 &&
    summary.pageErrors === 0 &&
    summary.failedRequests === 0 &&
    summary.blockedRequests === 0 &&
    !summary.answeredRequests
  )
}

/** One session's page health since it was last taken. */
export class PageHealthTally {
  private summary = emptyPageHealth()

  /** One diagnostic, as the Browser panel's issues list gets it. */
  note(diagnostic: BrowserDiagnosticFacts): void {
    const summary = this.summary

    switch (diagnosticKind(diagnostic)) {
      case 'console':
        if (diagnostic.level === 'error') {
          summary.consoleErrors++
        }
        break

      case 'page-error':
        summary.pageErrors++
        break

      case 'request': {
        // The session's own mock or offline state: listed apart, never a failure.
        const answeredBy = diagnostic.answeredBy
        const list = answeredBy ? (summary.answered ??= []) : summary.failed

        if (answeredBy) {
          summary.answeredRequests = (summary.answeredRequests ?? 0) + 1
        } else {
          summary.failedRequests++
        }

        if (list.length < REQUESTS_KEPT) {
          const { status, failure } = requestOutcome(diagnostic)
          list.push({
            url: diagnostic.url ?? '',
            ...(diagnostic.method ? { method: diagnostic.method } : {}),
            ...(status !== undefined ? { status } : {}),
            ...(status === undefined && failure ? { failure } : {}),
            ...(diagnostic.pageUrl ? { pageUrl: diagnostic.pageUrl } : {}),
            ...(answeredBy ? { answeredBy } : {}),
          })
        }
        break
      }

      case 'blocked':
        summary.blockedRequests++

        if (summary.blocked.length < REQUESTS_KEPT) {
          summary.blocked.push({
            url: diagnostic.url ?? '',
            ...(diagnostic.pageUrl ? { pageUrl: diagnostic.pageUrl } : {}),
          })
        }
        break
    }
  }

  /** What was seen since the last take; the tally starts again from nothing. */
  take(): PageHealthSummary {
    const summary = this.summary
    this.summary = emptyPageHealth()
    return summary
  }

  /** What was seen since the last take, kept. */
  peek(): PageHealthSummary {
    return this.summary
  }
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

function originOf(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined
  }

  try {
    const url = new URL(raw)
    return url.origin === 'null' ? undefined : url.origin
  } catch {
    return undefined
  }
}

/**
 * A URL as the line names it: path and query on the page's own origin, in full
 * elsewhere, without its fragment, cut to `PAGE_HEALTH_URL_CHARS`.
 */
export function pageHealthUrl(raw: string, pageUrl?: string): string {
  let shown = raw
  const hash = shown.indexOf('#')

  if (hash >= 0) {
    shown = shown.slice(0, hash)
  }

  const pageOrigin = originOf(pageUrl)

  if (pageOrigin) {
    try {
      const url = new URL(shown)

      if (url.origin === pageOrigin) {
        shown = `${url.pathname}${url.search}`
      }
    } catch {
      // Not a URL: shown as it is.
    }
  }

  shown = shown.replace(/\s+/g, ' ')
  return shown.length > PAGE_HEALTH_URL_CHARS ? `${shown.slice(0, PAGE_HEALTH_URL_CHARS - 1)}…` : shown
}

/**
 * Whether `url` is the icon a browser window asks a page's server for on its
 * own: `/favicon.ico` at the root, with no query. Only for a failed load no
 * request of the page stands behind: a page that asks for it itself is
 * counted like any request.
 */
export function isBrowserFaviconRequest(url: string): boolean {
  try {
    const parsed = new URL(url)
    return /^https?:$/.test(parsed.protocol) && parsed.pathname === '/favicon.ico' && parsed.search === ''
  } catch {
    return false
  }
}

/** A loopback host: `localhost` (and `*.localhost`), `127.x.x.x` or `[::1]`. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    /^127(\.\d{1,3}){3}$/.test(host) ||
    host === '[::1]' ||
    host === '::1'
  )
}

/**
 * Whether a request to `url` is to the app's own address, as the page-health
 * rule counts it: the origin of the page that made it, any
 * loopback address on any port (a page on one local port calls its API on
 * another), or one of `appAddresses` (the project's environments, a rerun's
 * base URL). Anything else is another site.
 */
export function isAppAddress(url: string, pageUrl?: string, appAddresses: readonly string[] = []): boolean {
  let parsed: URL

  try {
    parsed = new URL(url)
  } catch {
    return false
  }

  if (!/^https?:$/.test(parsed.protocol)) {
    return false
  }

  if (isLoopbackHost(parsed.hostname)) {
    return true
  }

  return [pageUrl, ...appAddresses].some((address) => !!address && originOf(address) === parsed.origin)
}

/**
 * `GET /missing.js 404`, or `GET https://api.example.com/x net::ERR_CONNECTION_REFUSED`;
 * the session's own doing marked after its outcome: `GET /api/items 500 (mocked)`.
 */
export function pageHealthRequest(request: PageHealthRequest): string {
  const outcome = request.status !== undefined ? String(request.status) : request.failure
  const mark = request.answeredBy === 'mock' ? '(mocked)' : request.answeredBy === 'offline' ? '(offline)' : undefined
  return [request.method, pageHealthUrl(request.url, request.pageUrl), outcome, mark].filter(Boolean).join(' ')
}

function listOf(names: string[], total: number, listed: number): string {
  const shown = names.slice(0, listed)

  if (shown.length === 0) {
    return ''
  }

  const more = total - shown.length
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ')
}

/**
 * The line: `Page health since the last step: no errors.`, or
 * `Page health since the last step: 1 console error, 1 page error, 2 failed
 * requests (GET /missing.js 404, GET /api/items?fail=1 500).`, with blocked
 * requests after: `…, 1 request blocked by the site rules
 * (https://ads.example.com/x.js).`, and the session's own last:
 * `Page health since the last step: no errors, 1 request not counted
 * (GET /api/items 500 (mocked)).`, then `speed` (`PageSpeedTally.take`) when
 * there is any. At most `PAGE_HEALTH_MAX_CHARS` characters: fewer requests are
 * named before the line is cut, and the speed sentences are never cut.
 */
export function formatPageHealth(
  summary: PageHealthSummary,
  label: string = PAGE_HEALTH_LABEL,
  speed: string = '',
): string {
  const limit = speed ? PAGE_HEALTH_MAX_CHARS - speed.length - 1 : PAGE_HEALTH_MAX_CHARS

  const failedNames = summary.failed.map(pageHealthRequest)
  const blockedNames = summary.blocked.map((entry) => pageHealthUrl(entry.url, entry.pageUrl))
  const answeredNames = (summary.answered ?? []).map(pageHealthRequest)
  const answeredRequests = summary.answeredRequests ?? 0

  const build = (failedListed: number, blockedListed: number, answeredListed: number): string => {
    const parts: string[] = []

    if (summary.consoleErrors > 0) {
      parts.push(plural(summary.consoleErrors, 'console error', 'console errors'))
    }

    if (summary.pageErrors > 0) {
      parts.push(plural(summary.pageErrors, 'page error', 'page errors'))
    }

    if (summary.failedRequests > 0) {
      const counted = plural(summary.failedRequests, 'failed request', 'failed requests')
      const names = listOf(failedNames, summary.failedRequests, failedListed)
      parts.push(names ? `${counted} (${names})` : counted)
    }

    if (parts.length === 0) {
      parts.push('no errors')
    }

    if (summary.blockedRequests > 0) {
      const counted = plural(
        summary.blockedRequests,
        'request blocked by the site rules',
        'requests blocked by the site rules',
      )
      const names = listOf(blockedNames, summary.blockedRequests, blockedListed)
      parts.push(names ? `${counted} (${names})` : counted)
    }

    if (answeredRequests > 0) {
      const counted = plural(answeredRequests, 'request not counted', 'requests not counted')
      const names = listOf(answeredNames, answeredRequests, answeredListed)
      parts.push(names ? `${counted} (${names})` : counted)
    }

    return `${label}: ${parts.join(', ')}.`
  }

  let failedListed = Math.min(PAGE_HEALTH_REQUESTS_LISTED, failedNames.length)
  let blockedListed = Math.min(PAGE_HEALTH_REQUESTS_LISTED, blockedNames.length)
  let answeredListed = Math.min(PAGE_HEALTH_REQUESTS_LISTED, answeredNames.length)
  let line = build(failedListed, blockedListed, answeredListed)

  // Too long: name fewer requests, the session's own first, then the longer list, until it fits.
  while (line.length > limit && failedListed + blockedListed + answeredListed > 0) {
    if (answeredListed > 0) {
      answeredListed--
    } else if (blockedListed > failedListed || failedListed === 0) {
      blockedListed--
    } else {
      failedListed--
    }

    line = build(failedListed, blockedListed, answeredListed)
  }

  if (line.length > limit) {
    line = `${line.slice(0, limit - 1)}…`
  }

  return speed ? `${line} ${speed}` : line
}

/** The Web Vitals a page-health line reports, in the order it names them. */
export const PAGE_SPEED_METRICS = ['LCP', 'CLS', 'INP'] as const

export type PageSpeedMetric = (typeof PAGE_SPEED_METRICS)[number]

export type PageSpeedRating = 'good' | 'needs-improvement' | 'poor'

/**
 * web-vitals' own thresholds: good at or under the first, poor over the
 * second, needs improvement between. LCP and INP in milliseconds, CLS unitless.
 */
export const PAGE_SPEED_THRESHOLDS: Readonly<Record<PageSpeedMetric, readonly [number, number]>> = {
  LCP: [2500, 4000],
  CLS: [0.1, 0.25],
  INP: [200, 500],
}

/** What the first speed sentence of a session says about the numbers. */
export const PAGE_SPEED_NOTE = 'measured in this browser, not a real device or network'

/** Characters of all the speed sentences of one line, at most; a page that does not fit waits for the next line. */
export const PAGE_SPEED_MAX_CHARS = 300

/** Page loads a page remembers, so a late report of one it left is not taken for a new load. */
const LOADS_KEPT = 20

export function isPageSpeedMetric(name: unknown): name is PageSpeedMetric {
  return typeof name === 'string' && (PAGE_SPEED_METRICS as readonly string[]).includes(name)
}

/** The rating of a value, by `PAGE_SPEED_THRESHOLDS`: the same as web-vitals' own. */
export function pageSpeedRating(metric: PageSpeedMetric, value: number): PageSpeedRating {
  const [good, poor] = PAGE_SPEED_THRESHOLDS[metric]
  return value <= good ? 'good' : value <= poor ? 'needs-improvement' : 'poor'
}

/** `LCP 4.5 s (poor)`, `CLS 0.27 (poor)`, `INP 608 ms (needs improvement)`. */
export function formatPageSpeedMetric(metric: PageSpeedMetric, value: number, rating: PageSpeedRating): string {
  const shown =
    metric === 'LCP' ? `${(value / 1000).toFixed(1)} s` : metric === 'CLS' ? value.toFixed(2) : `${Math.round(value)} ms`
  return `${metric} ${shown} (${rating === 'needs-improvement' ? 'needs improvement' : rating})`
}

/** One metric's latest value in a page load. */
interface PageSpeedValue {
  value: number
  rating: PageSpeedRating
}

/** One page's current load: its metrics, and the rating a line last said for each. */
interface PageSpeedLoad {
  load: string
  /** The loads this page had before, newest last. */
  earlier: string[]
  url: string
  latest: Map<PageSpeedMetric, PageSpeedValue>
  said: Map<PageSpeedMetric, PageSpeedRating>
}

/**
 * One session's page speed, per page (`K`: the page's webContents): the
 * latest LCP, CLS and INP of the page's current load, as web-vitals reports
 * them, and what a page-health line already said about them.
 *
 * A load is named by the page (a new document, or one restored from the
 * back-forward cache) and starts afresh; a late report of an earlier load is
 * dropped.
 */
export class PageSpeedTally<K> {
  private readonly pages = new Map<K, PageSpeedLoad>()
  private explained = false

  /** One report: `metric` is `value` now on `page`, in its load `load`, at `url`. */
  note(page: K, load: string, url: string, metric: PageSpeedMetric, value: number): void {
    if (!load || !Number.isFinite(value) || value < 0) {
      return
    }

    let current = this.pages.get(page)

    if (current && current.load !== load) {
      if (current.earlier.includes(load)) {
        return
      }

      // A new load of the page: nothing of the last one is said again.
      const earlier = [...current.earlier, current.load].slice(-LOADS_KEPT)
      current = { load, earlier, url, latest: new Map(), said: new Map() }
      this.pages.set(page, current)
    } else if (!current) {
      current = { load, earlier: [], url, latest: new Map(), said: new Map() }
      this.pages.set(page, current)
    }

    current.url = url
    current.latest.set(metric, { value, rating: pageSpeedRating(metric, value) })
  }

  /** A page that closed. */
  forget(page: K): void {
    this.pages.delete(page)
  }

  /**
   * The speed sentences since the last take, or "" when there is nothing new:
   * a metric that left "good" or changed its rating since a line last said it.
   * The first sentence of the session says how the numbers were measured.
   */
  take(): string {
    const sentences: string[] = []
    let length = 0

    for (const current of this.pages.values()) {
      const news: Array<[PageSpeedMetric, PageSpeedValue]> = []

      for (const metric of PAGE_SPEED_METRICS) {
        const latest = current.latest.get(metric)
        const said = current.said.get(metric)

        if (latest && latest.rating !== said && (latest.rating !== 'good' || said !== undefined)) {
          news.push([metric, latest])
        }
      }

      if (news.length === 0) {
        continue
      }

      const note = this.explained || sentences.length > 0 ? '' : ` (${PAGE_SPEED_NOTE})`
      const metrics = news.map(([metric, latest]) => formatPageSpeedMetric(metric, latest.value, latest.rating))
      const sentence = `Page speed of ${pageHealthUrl(current.url, current.url)}${note}: ${metrics.join(', ')}.`

      if (sentences.length > 0 && length + 1 + sentence.length > PAGE_SPEED_MAX_CHARS) {
        // Said in the next line instead: nothing of it is marked said.
        break
      }

      sentences.push(sentence)
      length += (sentences.length > 1 ? 1 : 0) + sentence.length

      for (const [metric, latest] of news) {
        current.said.set(metric, latest.rating)
      }
    }

    if (sentences.length > 0) {
      this.explained = true
    }

    return sentences.join(' ')
  }
}

/**
 * The line when nothing could be counted, never a guessed number:
 * `Page health: not read (trace format not recognised).` (for a source of
 * issues whose format is not known).
 */
export function formatPageHealthNotRead(reason: string, label: string = PAGE_HEALTH_LABEL): string {
  return `${label}: not read (${reason}).`
}
