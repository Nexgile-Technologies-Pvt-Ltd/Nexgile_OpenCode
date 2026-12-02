/**
 * Browser issues (BRW-06): what went wrong on the pages of one of the browser's sessions, as the
 * Browser panel's issues list shows it and as Send to chat or Copy writes it out.
 *
 * The main process records each issue (`BrowserDiagnostic`) as it happens: a console error or
 * warning, an exception the page threw and nothing caught, a request that failed (a status of 400
 * or more, or no response), and a request the site rules refused. The same entries feed the
 * page-health line of the agent's next result (`browser-page-health.ts`).
 *
 * WHAT IS ONE ROW. A failed request is its method, URL and outcome (`502`, or
 * `net::ERR_CONNECTION_REFUSED`): three 502s of one image are one row ×3, and a 502 of another
 * image is a row of its own. A console line or an exception is its words and where it came from.
 * A blocked request is the site rule's words, listing the URLs it refused.
 *
 * Browser-safe: the renderer draws the rows from it, the main process records with its types.
 */

export type BrowserDiagnosticLevel = 'error' | 'warning' | 'info' | 'blocked'

/**
 * What an issue is about; the list badges and groups by it.
 * - `console`: a line the page logged (`console.error`, `console.warn`).
 * - `page-error`: an exception the page threw and nothing caught.
 * - `request`: a request that failed: a status of 400 or more, or no response.
 * - `blocked`: a request the site rules refused.
 */
export type BrowserDiagnosticKind = 'console' | 'page-error' | 'request' | 'blocked'

/** Where in the page's code a line or an exception came from; line and column 1-based. */
export interface BrowserDiagnosticSource {
  url: string
  line?: number
  column?: number
}

export interface BrowserDiagnosticFacts {
  level: BrowserDiagnosticLevel
  text: string
  kind?: BrowserDiagnosticKind
  /** When it happened, epoch milliseconds. */
  at?: number
  /** The request's URL (`request`, `blocked`). */
  url?: string
  method?: string
  /** The HTTP status of a failed response. */
  status?: number
  statusText?: string
  /** The network error of a request that got no response, as Chrome names it: `net::ERR_CONNECTION_REFUSED`. */
  failure?: string
  /** What the request was for: `mainFrame`, `script`, `xhr`, `image`… */
  resourceType?: string
  /** The page that made the request or logged the line. */
  pageUrl?: string
  /** Where a console line or an exception came from. */
  source?: BrowserDiagnosticSource
  /**
   * A failed request the session caused itself: a response its own mock gave, or a failure because
   * it was offline. Page health lists it marked `(mocked)` or `(offline)` and never counts it.
   */
  answeredBy?: 'mock' | 'offline'
}

export interface BrowserDiagnostic extends BrowserDiagnosticFacts {
  /** The main process's number for it, unique per browser. */
  id?: number
  /** `source` as a file of the session's folder, at a line it has (a dev server serving `/src/App.tsx` as is). */
  sourceFile?: string
  sourceLine?: number
}

/** Chrome's console line for a failed request; the URL is in the line's location, never its words. */
export const FAILED_RESOURCE_LINE =
  /^Failed to load resource: (?:the server responded with a status of (\d{3})(?: \(([^)]*)\))?|(net::[A-Za-z0-9_.]+))/

/** Distinct URLs a blocked group lists. */
const GROUP_URLS_KEPT = 20

/** Characters of a URL in a row before its middle gives way to `…`. */
export const SHORT_URL_CHARS = 80

export function diagnosticKind(diagnostic: Pick<BrowserDiagnosticFacts, 'kind' | 'level'>): BrowserDiagnosticKind {
  if (diagnostic.kind) return diagnostic.kind
  return diagnostic.level === 'blocked' ? 'blocked' : 'console'
}

/** The outcome of a failed request: its status, or the network error when it got no response. */
export function requestOutcome(diagnostic: BrowserDiagnosticFacts): { status?: number; statusText?: string; failure?: string } {
  if (diagnostic.status !== undefined || diagnostic.failure !== undefined) {
    return {
      ...(diagnostic.status !== undefined ? { status: diagnostic.status } : {}),
      ...(diagnostic.statusText ? { statusText: diagnostic.statusText } : {}),
      ...(diagnostic.failure ? { failure: diagnostic.failure } : {}),
    }
  }
  const match = FAILED_RESOURCE_LINE.exec(diagnostic.text)
  if (!match) return {}
  if (match[1]) return { status: Number(match[1]), ...(match[2] ? { statusText: match[2] } : {}) }
  return { failure: match[3] }
}

/** `502 Bad Gateway`, or the network error without its `net::` prefix: `ERR_CONNECTION_REFUSED`. */
export function outcomeLabel(diagnostic: BrowserDiagnosticFacts): string | undefined {
  const { status, statusText, failure } = requestOutcome(diagnostic)
  if (status !== undefined) return statusText ? `${status} ${statusText}` : String(status)
  return failure?.replace(/^net::/, '')
}

/** A URL without its fragment, which never reaches the server. */
function withoutHash(raw: string): string {
  const at = raw.indexOf('#')
  return at >= 0 ? raw.slice(0, at) : raw
}

/** Which row an issue belongs to. */
export function diagnosticGroupKey(diagnostic: BrowserDiagnostic): string {
  const kind = diagnosticKind(diagnostic)
  switch (kind) {
    case 'request': {
      const { status, failure } = requestOutcome(diagnostic)
      const url = diagnostic.url ? withoutHash(diagnostic.url) : diagnostic.text
      return [kind, diagnostic.method ?? '', status ?? failure ?? '', url].join('\u0000')
    }
    case 'blocked':
      return [kind, diagnostic.text].join('\u0000')
    default:
      return [kind, diagnostic.level, diagnostic.text, diagnostic.source?.url ?? '', diagnostic.source?.line ?? ''].join('\u0000')
  }
}

/** One row of the issues list. */
export interface BrowserDiagnosticGroup {
  key: string
  kind: BrowserDiagnosticKind
  level: BrowserDiagnosticLevel
  count: number
  /** The occurrences' ids, oldest first. */
  ids: number[]
  first: BrowserDiagnostic
  /** The most recent occurrence: the row shows its words, URL and time. */
  latest: BrowserDiagnostic
  /** The distinct URLs, most recent first: one for a request, those a blocked group refused. */
  urls: string[]
  /** More distinct URLs than `urls` lists. */
  moreUrls: number
}

/**
 * The rows of the issues list, the one whose latest occurrence is most recent first: a new failure
 * shows at the top without scrolling, and a repeating one moves up with its count.
 */
export function groupDiagnostics(diagnostics: readonly BrowserDiagnostic[]): BrowserDiagnosticGroup[] {
  const groups = new Map<string, { group: BrowserDiagnosticGroup; last: number; seen: Set<string> }>()

  diagnostics.forEach((diagnostic, index) => {
    const key = diagnosticGroupKey(diagnostic)
    let entry = groups.get(key)
    if (!entry) {
      entry = {
        group: {
          key,
          kind: diagnosticKind(diagnostic),
          level: diagnostic.level,
          count: 0,
          ids: [],
          first: diagnostic,
          latest: diagnostic,
          urls: [],
          moreUrls: 0,
        },
        last: index,
        seen: new Set(),
      }
      groups.set(key, entry)
    }
    const { group } = entry
    group.count++
    group.latest = diagnostic
    entry.last = index
    if (typeof diagnostic.id === 'number') group.ids.push(diagnostic.id)
    if (diagnostic.url) {
      const url = withoutHash(diagnostic.url)
      entry.seen.delete(url)
      entry.seen.add(url)
    }
  })

  return [...groups.values()]
    .sort((a, b) => b.last - a.last)
    .map(({ group, seen }) => {
      const urls = [...seen].reverse()
      return { ...group, urls: urls.slice(0, GROUP_URLS_KEPT), moreUrls: Math.max(0, urls.length - GROUP_URLS_KEPT) }
    })
}

function middleClip(text: string, max: number): string {
  if (text.length <= max) return text
  const tail = Math.floor((max - 1) / 3)
  return `${text.slice(0, max - 1 - tail)}…${text.slice(text.length - tail)}`
}

/**
 * A URL as a row shows it: the path and query on the page's own origin, the host and path
 * elsewhere, the type of a `data:` URL, the middle elided past `max` characters. The full URL is
 * in the row's details.
 */
export function shortUrl(raw: string, pageUrl?: string, max = SHORT_URL_CHARS): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return middleClip(raw, max)
  }
  if (url.protocol === 'data:' || url.protocol === 'blob:') {
    return middleClip(`${url.protocol}${url.pathname.split(/[,;]/)[0]}`, max)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return middleClip(withoutHash(raw), max)
  let sameOrigin = false
  try {
    sameOrigin = pageUrl !== undefined && new URL(pageUrl).origin === url.origin
  } catch {
    sameOrigin = false
  }
  const path = `${url.pathname}${url.search}`
  return middleClip(sameOrigin ? path : `${url.host}${path === '/' ? '' : path}`, max)
}

/** The file name and line of a source location, as a row's corner shows it: `app.js:3`. */
export function shortSource(source: BrowserDiagnostic['source']): string | undefined {
  if (!source?.url) return undefined
  let name = source.url
  try {
    const url = new URL(source.url)
    name = url.pathname.split('/').filter(Boolean).pop() ?? url.host
  } catch {
    name = source.url.split(/[\\/]/).filter(Boolean).pop() ?? source.url
  }
  return `${middleClip(name || source.url, 48)}${source.line ? `:${source.line}` : ''}`
}

/** `17:42:05`, local time, the same on every machine's locale. */
export function clockTime(at: number): string {
  const date = new Date(at)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}

/** What each kind is called in words written out (the chat box, the clipboard). */
export const DIAGNOSTIC_KIND_WORDS: Record<BrowserDiagnosticKind, string> = {
  console: 'Console',
  'page-error': 'Uncaught exception',
  request: 'Failed request',
  blocked: 'Blocked by the site rules',
}

const MAX_FIELD_CHARS = 1_000
const MAX_URL_CHARS = 2_048

/**
 * One field written by a page or its server, made safe to put in a markdown list item: on one
 * line (every character that could begin a new line becomes a space), clamped, and with no backtick to open a code span the words
 * after it could escape from. The composer is one Enter away from the model, so page text must
 * never become a heading or a new instruction there.
 */
function field(value: unknown, maxChars = MAX_FIELD_CHARS): string {
  // eslint-disable-next-line no-control-regex
  const flat = String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').slice(0, maxChars)
  return flat.replace(/`/g, "'").trim()
}

function timesWords(group: BrowserDiagnosticGroup): string {
  const count = group.count === 1 ? 'once' : `${group.count} times`
  const first = group.first.at
  const last = group.latest.at
  if (last === undefined) return count
  // Within one second, "17:42:05 to 17:42:05" says nothing "at 17:42:05" does not.
  if (group.count > 1 && first !== undefined && clockTime(first) !== clockTime(last)) {
    return `${count}, ${clockTime(first)} to ${clockTime(last)}`
  }
  return `${count}, at ${clockTime(last)}`
}

/**
 * Groups as a markdown list, for the composer and the clipboard. Full URLs, never the short ones:
 * whoever reads it next has no row to expand.
 */
export function formatDiagnosticGroups(groups: readonly BrowserDiagnosticGroup[], heading: string): string {
  const lines = [`## ${field(heading, 120)}`, '']

  groups.forEach((group, index) => {
    const latest = group.latest
    const n = `${index + 1}.`
    const indent = ' '.repeat(n.length + 1)
    const when = timesWords(group)

    switch (group.kind) {
      case 'request': {
        const outcome = outcomeLabel(latest)
        const target = [latest.method ? field(latest.method, 16) : '', field(latest.url ?? '', MAX_URL_CHARS)].filter(Boolean).join(' ')
        lines.push([
          `${n} ${DIAGNOSTIC_KIND_WORDS.request}: ${target || field(latest.text)}`,
          outcome ? ` → ${field(outcome, 120)}` : '',
          latest.resourceType ? ` (${field(latest.resourceType, 32)})` : '',
          `, ${when}`,
        ].join(''))
        if (latest.pageUrl) lines.push(`${indent}- Page: ${field(latest.pageUrl, MAX_URL_CHARS)}`)
        break
      }
      case 'blocked': {
        // The rule's words start "Blocked:" and end in a full stop: the kind already says the one,
        // and the times follow the other.
        const words = field(latest.text).replace(/^Blocked:\s*/i, '').replace(/\.$/, '')
        lines.push(`${n} ${DIAGNOSTIC_KIND_WORDS.blocked}: ${words}, ${when}`)
        for (const url of group.urls) lines.push(`${indent}- ${field(url, MAX_URL_CHARS)}`)
        if (group.moreUrls > 0) lines.push(`${indent}- and ${group.moreUrls} more`)
        break
      }
      default: {
        const words = group.kind === 'page-error' ? DIAGNOSTIC_KIND_WORDS['page-error'] : `${DIAGNOSTIC_KIND_WORDS.console} ${group.level}`
        lines.push(`${n} ${words}, ${when}: ${field(latest.text)}`)
        if (latest.source?.url) {
          const at = [latest.source.line, latest.source.column].filter(part => part !== undefined).join(':')
          lines.push(`${indent}- Source: ${field(latest.source.url, MAX_URL_CHARS)}${at ? `:${at}` : ''}`)
        }
        if (latest.sourceFile) {
          const line = latest.sourceLine ? `:${latest.sourceLine}` : ''
          lines.push(`${indent}- File: \`${field(latest.sourceFile, 512)}${line}\``)
        }
        if (latest.pageUrl) lines.push(`${indent}- Page: ${field(latest.pageUrl, MAX_URL_CHARS)}`)
        break
      }
    }
  })

  return lines.join('\n')
}

/** Issues one browser keeps for the panel; older ones drop off first. */
export const BROWSER_DIAGNOSTICS_KEPT = 500
