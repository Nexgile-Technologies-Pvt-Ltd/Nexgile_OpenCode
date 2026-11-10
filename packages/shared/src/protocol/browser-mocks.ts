/**
 * Request mocking (BRW-14): what browser_tool's `route`, `route-list` and `unroute` take, check
 * and say. The Coding Agent's `browser_route`, `browser_route_list` and `browser_unroute` (its
 * `browserMocks.ts`), with OpenCode's command names in the words. Offline is BRW-10's
 * `network-state`; the session's offline state is named here too.
 *
 * A mock only ANSWERS a request, and only one the site rules have already allowed (the main
 * process answers it after the session's `webRequest` site guard let it through): it never changes
 * a request or sends it on. Its pattern is tied to one site when it is added: the site it names,
 * which the rules must allow, or, when it names none, the site of the page open at the time. A glob
 * in the site is refused, so what a mock may answer for is always one site the rules were asked
 * about.
 *
 * There is no slow state: only `online` and `offline`.
 *
 * PURE: no Electron, no fs.
 */

/** A mocked response's body, at most (UTF-8 bytes). */
export const BROWSER_MOCK_BODY_MAX_BYTES = 256 * 1024

/** Mocks one session keeps, at most. */
export const BROWSER_MOCKS_MAX = 50

/** Characters of a pattern, at most. */
const PATTERN_MAX_CHARS = 2_000

/** The words every result of a mocked session ends with, before the page-health line. */
export const BROWSER_MOCKED_LABEL = 'Mocked in this session'

export interface BrowserMock {
  /** As the agent wrote it: what `unroute` and the list name it by. */
  pattern: string
  /** The one site it answers for: the pattern's own, or the page's when it named none. */
  origin: string
  status: number
  body: string
  contentType?: string
}

/** What `route` asks for, before it is checked. */
export interface BrowserRouteArgs {
  pattern?: unknown
  status?: unknown
  body?: unknown
  contentType?: unknown
  headers?: unknown
  removeHeaders?: unknown
}

export type BrowserMockParse = { ok: true; mock: BrowserMock } | { ok: false; message: string }

/** The refusal for anything that would change a request or send it on. */
export const MOCK_ANSWERS_ONLY =
  "route here only answers requests with a response you give (a status, a body, or both): it never changes a request's headers and never sends a request on to the network. Nothing was added."

const GLOB_CHARS = /[*?{}[\]\\]/

/** Whether a `route` call asks to change a request's headers. An argument left empty is none. */
export function browserRouteChangesHeaders(args: BrowserRouteArgs): boolean {
  const { headers, removeHeaders } = args
  const header = headers !== undefined && headers !== null && headers !== '' && !(Array.isArray(headers) && headers.length === 0)
  const removal = removeHeaders !== undefined && removeHeaders !== null && !(typeof removeHeaders === 'string' && removeHeaders.trim() === '')
  return header || removal
}

/**
 * The arguments of `route`, checked, as the mock they describe. `pageUrl` is the session's current
 * page: the site of a pattern that names none.
 */
export function parseBrowserMock(args: BrowserRouteArgs, pageUrl: string | undefined): BrowserMockParse {
  if (browserRouteChangesHeaders(args)) return { ok: false, message: MOCK_ANSWERS_ONLY }
  const pattern = args.pattern
  if (typeof pattern !== 'string' || pattern.trim() === '') {
    return { ok: false, message: 'route needs a pattern, for example "**/api/items". Nothing was added.' }
  }
  if (pattern.length > PATTERN_MAX_CHARS) {
    return { ok: false, message: `The pattern is longer than ${PATTERN_MAX_CHARS} characters. Nothing was added.` }
  }
  const { status, body, contentType } = args
  if (status === undefined && body === undefined) return { ok: false, message: MOCK_ANSWERS_ONLY }
  if (status !== undefined && (typeof status !== 'number' || !Number.isInteger(status) || status < 200 || status > 599)) {
    return { ok: false, message: '--status must be a whole number from 200 to 599. Nothing was added.' }
  }
  if (body !== undefined && typeof body !== 'string') {
    return { ok: false, message: '--body must be text (a JSON body is a JSON string). Nothing was added.' }
  }
  if (body !== undefined && utf8Bytes(body) > BROWSER_MOCK_BODY_MAX_BYTES) {
    return { ok: false, message: `--body is larger than ${BROWSER_MOCK_BODY_MAX_BYTES / 1024} KB. Nothing was added.` }
  }
  if (contentType !== undefined && (typeof contentType !== 'string' || contentType.length > 200 || /[\r\n]/.test(contentType))) {
    return { ok: false, message: '--content-type must be one line, for example "application/json". Nothing was added.' }
  }
  try {
    globToRegExp(pattern)
  } catch (error) {
    return { ok: false, message: `${error instanceof Error ? error.message : 'The pattern is not valid'}. Nothing was added.` }
  }
  const site = siteOfPattern(pattern, pageUrl)
  if (!site.ok) return site
  return {
    ok: true,
    mock: {
      pattern,
      origin: site.origin,
      status: (status as number | undefined) ?? 200,
      body: (body as string | undefined) ?? '',
      ...(contentType ? { contentType: contentType as string } : {}),
    },
  }
}

/**
 * The one site a pattern answers for: the one it names (`http://127.0.0.1:4780/api/**`), or the
 * current page's when it starts with `*` or `/` (`**\/api/items`).
 */
export function siteOfPattern(pattern: string, pageUrl: string | undefined): { ok: true; origin: string; named: boolean } | { ok: false; message: string } {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(pattern)
  if (scheme) {
    const named = /^(https?):\/\/([^/]*)(\/|$)/i.exec(pattern)
    if (!named) {
      return { ok: false, message: `A mock answers only http and https requests: "${pattern.slice(0, 80)}" is not one. Nothing was added.` }
    }
    if (GLOB_CHARS.test(named[2]!) || named[2] === '') {
      return {
        ok: false,
        message: "Write the pattern's site out in full (for example http://127.0.0.1:4780/api/**), or start the pattern with ** for the page's own site: a mock answers for one site. Nothing was added.",
      }
    }
    try {
      return { ok: true, origin: new URL(`${named[1]}://${named[2]}`).origin, named: true }
    } catch {
      return { ok: false, message: `"${named[1]}://${named[2]}" is not a site. Nothing was added.` }
    }
  }
  if (!pattern.startsWith('*') && !(pattern.startsWith('/') && !pattern.startsWith('//'))) {
    return {
      ok: false,
      message: 'Start the pattern with the site (for example "http://127.0.0.1:4780/api/**") or with ** or / for the current page\'s site (for example "**/api/items"). Nothing was added.',
    }
  }
  let page: URL | undefined
  try {
    page = pageUrl ? new URL(pageUrl) : undefined
  } catch {
    page = undefined
  }
  if (!page || (page.protocol !== 'http:' && page.protocol !== 'https:')) {
    return {
      ok: false,
      message: "Open the app's page first: a pattern with no site answers for the current page's site, and this session has none yet. Nothing was added.",
    }
  }
  return { ok: true, origin: page.origin, named: false }
}

/** Whether a mock answers this request URL: its site, and its pattern over the whole URL (Playwright's glob). */
export function browserMockMatches(mock: BrowserMock, url: string): boolean {
  let origin: string
  try {
    origin = new URL(url).origin
  } catch {
    return false
  }
  if (origin !== mock.origin) return false
  const glob = mock.pattern.startsWith('/') ? `${mock.origin}${mock.pattern}` : mock.pattern
  return globToRegExp(glob).test(url)
}

/** The newest mock that answers `url` (a later route over the same URLs wins, as in Playwright). */
export function browserMockFor(mocks: readonly BrowserMock[], url: string): BrowserMock | undefined {
  for (let index = mocks.length - 1; index >= 0; index--) {
    if (browserMockMatches(mocks[index]!, url)) return mocks[index]
  }
  return undefined
}

/** One mock in a line: `**\/api/items → 500`, `**\/api/items → 200 with a 2-byte body`. */
export function describeBrowserMock(mock: BrowserMock): string {
  const bytes = utf8Bytes(mock.body)
  const body = bytes > 0 ? ` with a ${bytes}-byte ${mock.contentType ? `${mock.contentType} ` : ''}body` : ''
  return `${mock.pattern} → ${mock.status}${body}`
}

/** What a session answers itself, as the Browser panel's "Mocked" badge shows it. */
export interface BrowserMockedState {
  routes: string[]
  offline: boolean
}

/**
 * A session's mocked state, or undefined when it answers nothing itself. A pattern two sites share
 * names each route's site, so two sites mocked are told apart from one mocked twice.
 */
export function browserMockedState(mocks: readonly BrowserMock[], offline: boolean): BrowserMockedState | undefined {
  if (mocks.length === 0 && !offline) return undefined
  const sitesOf = new Map<string, number>()
  for (const mock of mocks) sitesOf.set(mock.pattern, (sitesOf.get(mock.pattern) ?? 0) + 1)
  const routes = mocks.map((mock) => ((sitesOf.get(mock.pattern) ?? 0) > 1 ? `${describeBrowserMock(mock)} (${mock.origin})` : describeBrowserMock(mock)))
  return { routes, offline }
}

/** The line every result of a mocked session ends with, or undefined when nothing is mocked. */
export function browserMockedLine(mocks: readonly BrowserMock[], offline: boolean): string | undefined {
  const state = browserMockedState(mocks, offline)
  const parts = [...(state?.routes ?? []), ...(state?.offline ? ['offline'] : [])]
  return parts.length > 0 ? `${BROWSER_MOCKED_LABEL}: ${parts.join('; ')}.` : undefined
}

/** `route-list`'s result. */
export function formatBrowserMockList(mocks: readonly BrowserMock[], offline: boolean): string {
  const network = offline ? 'The network is offline.' : 'The network is online.'
  if (mocks.length === 0) return `No routes in this session. ${network}`
  return [
    'Routes in this session (newest last; each answers an allowed request of its site, after the site rules):',
    ...mocks.map((mock) => `- ${describeBrowserMock(mock)} (${mock.origin})`),
    network,
  ].join('\n')
}

/** `route`'s answer once the mock is in place. */
export function browserRouteAddedText(mock: BrowserMock, replaced: boolean): string {
  return `${replaced ? 'Replaced' : 'Added'}: ${describeBrowserMock(mock)}, for ${mock.origin}. From now on it answers this session's requests that match it there, once the site rules allow them; reload the page or repeat the action to see it. unroute removes it.`
}

/** `unroute`'s answer. */
export function browserUnrouteText(removed: number, pattern: string | undefined): string {
  if (removed === 0) {
    return pattern
      ? `No route has the pattern ${JSON.stringify(pattern)}. Nothing was removed. route-list lists them.`
      : 'There were no routes. Nothing was removed.'
  }
  return `Removed ${removed === 1 ? '1 route' : `${removed} routes`}${pattern ? ` for ${JSON.stringify(pattern)}` : ''}: those requests go to the app again.`
}

/**
 * Playwright's glob (`playwright-core`'s `globToRegexPattern`): `*` is any characters but `/`, `**`
 * any characters, `{a,b}` either, `\` escapes, and everything else, `?` included, is itself.
 * Throws on an unbalanced `{`.
 */
export function globToRegExp(glob: string): RegExp {
  const tokens = ['^']
  let inGroup = false
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index]!
    if (char === '\\' && index + 1 < glob.length) {
      tokens.push(escapeRegExpChar(glob[++index]!))
      continue
    }
    if (char === '*') {
      const before = glob[index - 1]
      let stars = 1
      while (glob[index + 1] === '*') {
        stars++
        index++
      }
      if (stars > 1) {
        if (glob[index + 1] === '/') {
          tokens.push(before === '/' ? '((.+/)|)' : '(.*/)')
          index++
        } else {
          tokens.push('(.*)')
        }
      } else {
        tokens.push('([^/]*)')
      }
      continue
    }
    if (char === '{') {
      if (inGroup) throw new Error(`The pattern ${JSON.stringify(glob)} nests "{", which is not supported`)
      inGroup = true
      tokens.push('(')
    } else if (char === '}') {
      if (!inGroup) throw new Error(`The pattern ${JSON.stringify(glob)} has a "}" with no "{"`)
      inGroup = false
      tokens.push(')')
    } else if (char === ',') {
      tokens.push(inGroup ? '|' : '\\,')
    } else {
      tokens.push(escapeRegExpChar(char))
    }
  }
  if (inGroup) throw new Error(`The pattern ${JSON.stringify(glob)} has a "{" with no "}"`)
  tokens.push('$')
  return new RegExp(tokens.join(''))
}

const REGEXP_SPECIAL = new Set(['$', '^', '+', '.', '*', '(', ')', '|', '\\', '?', '{', '}', '[', ']'])

function escapeRegExpChar(char: string): string {
  return REGEXP_SPECIAL.has(char) ? `\\${char}` : char
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

/**
 * Page JavaScript that answers the page's own requests in the app's place: `fetch`,
 * `XMLHttpRequest` or `WebSocket` replaced, or a `Response` made up. The page-health line cannot
 * see such an answer, and no "Mocked in this session" line names it: `route` is the way, and every
 * result then names it.
 */
const ANSWERS_IN_THE_PAGE: readonly RegExp[] = [
  /\bnew\s+Response\s*\(/,
  /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*=(?![=>])/,
  /\b(?:XMLHttpRequest|WebSocket)\.prototype\.\w+\s*=(?![=>])/,
  /\bdefineProperty\s*\([^,]*,\s*["'`](?:fetch|XMLHttpRequest|WebSocket|EventSource)["'`]/,
]

/** Whether an `evaluate` expression answers the page's requests itself. */
export function browserEvaluateAnswersRequests(expression: unknown): boolean {
  return typeof expression === 'string' && ANSWERS_IN_THE_PAGE.some((pattern) => pattern.test(expression))
}

/** The refusal for such an expression. */
export const BROWSER_EVALUATE_ANSWERS_REFUSAL =
  "evaluate never answers the page's requests in the app's place (fetch, XMLHttpRequest or WebSocket replaced, or a Response made up): the page would show what the app never sent, and its page-health line cannot see it. Answer a request with route instead: every result then names it. Nothing was run."
