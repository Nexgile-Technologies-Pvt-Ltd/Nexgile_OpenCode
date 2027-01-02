/**
 * The suite's two automatic guards (WEB-11 step 3), as plain classes so `bun test` checks them:
 *
 * - `ConsoleGuard`: fails the test on any `console.error`, uncaught exception or unhandled rejection
 *   (Playwright reports both as `pageerror`) of its page that the test did not allow.
 * - `RequestGuard`: records every request of the test's browser context and fails the test when one
 *   goes to an origin other than those of `defaultAllowedOrigins` or one the test opens on purpose
 *   (`allow`). The request itself is not stopped, so what the page
 *   does stays the same; the test fails at its end with every address named.
 *
 * `fixtures.ts` makes both automatic fixtures (`consoleGuard`, `requestGuard`).
 */
import { originOf, type StackUrls } from './stack.ts'
import { savesSigns } from '@nexgile/ui/from-right-looks'
import { partsOn } from './parts.ts'

/**
 * GitHub's pages a nightly run opens (`NEXGILE_E2E_NIGHTLY=1`, real GitHub): sign-in, the App's
 * install page and pull request pages, and the hosts those pages load their own files from.
 */
export const NIGHTLY_GITHUB_ORIGINS: readonly string[] = [
  'https://github.com',
  'https://api.github.com',
  'https://github.githubassets.com',
  'https://avatars.githubusercontent.com',
  'https://collector.github.com',
]

/**
 * Origins every test may reach (step 3): the web app, the frames origin (WEB-13), the development
 * sign-in, the stack origins a journey opens on purpose (the fake GitHub's install page, WEB-04;
 * the object store's signed URLs, WEB-14; the fake OAuth MCP server's sign-in page, WEB-16), in a
 * nightly run GitHub's own pages, and `NEXGILE_E2E_ALLOWED_ORIGINS` (comma-separated).
 */
export function defaultAllowedOrigins(stack: StackUrls, env: Record<string, string | undefined> = process.env): string[] {
  const extra = (env.NEXGILE_E2E_ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean)
  const nightly = env.NEXGILE_E2E_NIGHTLY === '1' ? NIGHTLY_GITHUB_ORIGINS : []
  const origins = [stack.web, stack.frames, stack.oidc, stack.fakeGithub, stack.objectStorage, stack.fakeOauthMcp, ...nightly, ...extra]
  return [...new Set(origins.map(o => originOf(o)))]
}

/** A browser message that is not the app's: allowed in every test, with the reason. */
/** `where`: only about this address; `null`: only where the browser names no address, as no code of the page asked. */
export const DEFAULT_CONSOLE_ALLOW: ReadonlyArray<{ pattern: RegExp; where?: RegExp | null; reason: string }> = [
  {
    // apps/web/index.html asks for `interactive-widget=resizes-content` (the on-screen keyboard in
    // Chromium and Firefox); WebKit does not know the key and says so as an error, three times
    pattern: /^Viewport argument key "interactive-widget" not recognized and ignored\.$/,
    reason: 'WebKit does not know the viewport key interactive-widget',
  },
  {
    // A ResizeObserver callback changed a size it observes (a frame growing to its page, a chart
    // drawing): the HTML standard has the browser deliver the rest in the next frame and report
    // this as an error event, which WebKit and Firefox pass on as an uncaught error
    pattern: /^ResizeObserver loop (completed with undelivered notifications|limit exceeded)\.?$/,
    reason: 'the browser reports a ResizeObserver loop it resolved in the next frame',
  },
  {
    // A page's own call to platform-api that a navigation cut off (the test opened the next page
    // while the last one was still asking, for example right after the `org` fixture's sign-in):
    // WebKit reports the cancelled fetch as an uncaught "access control checks" error, although a
    // same-origin request has none and the app handles the rejection. Only the web app's /api/v1/
    // (WebKit writes the address as `http: /localhost:5180/…`), and the app's own compiled programs (.wasm), which a
    // worker fetches: one that is missing is reported as "Failed to load resource" with the status, and stays caught.
    // Also the site's first page, `/`, which the app reads when a part of it did not load (src/shell/new-build.ts): the
    // navigation that cancels the part cancels that question too. And the parts of the built app that a page names ahead
    // of their use (`<link rel="modulepreload">`): a WebKit without that kind of link gets them from a `fetch` of the
    // bundler's. One that is missing is reported with its status, and stays caught.
    pattern: /^Fetch API cannot load https?: ?\/{1,2}(?:localhost|127\.0\.0\.1)(?::\d+)?\/(?:api\/v1\/\S*|\S+\.wasm|assets\/[\w.-]+\.js)? due to access control checks\.$/,
    reason: 'WebKit reports a same-origin platform call, a compiled program or a part of the app or the question for a newer version, that a navigation cancelled, as an access control error',
  },
  {
    // A lazily loaded module of the app that a navigation cut off (the tab sent to sign in by a 401, a test opening
    // the next page while the last one still loads its code): Firefox reports the cancelled import as an uncaught
    // "error loading dynamically imported module", although the page goes on and nothing failed (people.ts waits
    // for a heading after a sign-in for the same reason). Firefox writes the same text for an import that really
    // fails, so Chromium and WebKit, which say nothing about a cancelled import and report a failed one in their own
    // words, still catch that. Only the app's own modules (same origin).
    pattern: /^TypeError: error loading dynamically imported module: https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\S+$/,
    reason: 'Firefox reports a lazily loaded module that a navigation cancelled as an uncaught error',
  },
  {
    // The styles of such a module, which Vite loads before it: a navigation cuts them off too, and Vite rejects the
    // import with its own error, which React logs. Styles that are really missing are reported by Chromium and WebKit
    // as well (`Failed to load resource: …` with the status), and that stays caught. Only the app's own files.
    pattern: /^(?:Error: )?Unable to preload CSS for https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\S+\.css$/,
    reason: 'Vite reports the styles of a lazily loaded module that a navigation cancelled as an error',
  },
  {
    // The same in WebKit: a navigation (the `signInNew` fixture opening its page again, a reload, a 401 sending the
    // tab to sign in) cancels the lazy imports still loading ("Load request cancelled") and WebKit rejects each with
    // "Importing a module script failed.". WebKit says nothing else about a cancelled load, and always logs the
    // cause of a real failure as well (`Failed to load resource: …` with the status or network error, a
    // SyntaxError), which stays caught; Chromium reports every failed import in its own words.
    pattern: /^(?:TypeError: )?Importing a module script failed\.$/,
    reason: 'WebKit reports a lazily loaded module that a navigation cancelled as an uncaught error',
  },
  {
    // WebKit also writes a module load of the app's own origin that a navigation cut off as "Cannot load … due to
    // access control checks", although a same-origin load has none (as for `fetch` above). Only the app's own
    // origin (the dev server serves the packages' sources under /@fs/). A worker's module gives an uncaught error with
    // the address as `http: /localhost:5180/…`.
    pattern: /^Cannot load https?: ?\/{1,2}(?:localhost|127\.0\.0\.1)(?::\d+)?\/\S+ due to access control checks\.$/,
    reason: 'WebKit reports a same-origin module load that a navigation cancelled as an access control error',
  },
  {
    // An event stream of the app (`EventSource`: notifications, a spec project's events) still open when the page
    // navigates or closes: Firefox reports the cut stream as an error, "The connection to … was interrupted while
    // the page was loading", although the app closes it on its own next page and nothing failed. Chromium says
    // nothing; WebKit has words of its own (next). Only the app's own /api/v1/ streams (same origin), with Firefox's
    // own wrapper.
    pattern: /^\[JavaScript Error: "The connection to https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/v1\/\S+ was interrupted while the page was loading\." \{file: "[^"]*" line: \d+\}\]$/,
    reason: 'Firefox reports an app event stream that a navigation cut off as an error',
  },
  {
    // The connection of an open document (its WebSocket, `/collab?ticket=…`) or of a workspace (`/rpc?…`) when the page
    // is loaded again or left while it is being opened: Firefox reports it with one of these sentences or both,
    // although the next page opens its own. It writes the first also when the server refuses, which Chromium and
    // WebKit report as well, in words of their own that stay caught. Only these connections of the app.
    pattern: /^\[JavaScript Error: "(?:Firefox can.t establish a connection to the server at|The connection to) wss?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/v1\/orgs\/[\w-]+\/(?:collab|workspaces\/[\w-]+\/rpc)\?[^\s"]+(?: was interrupted while the page was loading)?\." \{file: "[^"]*" line: \d+\}\]$/,
    reason: 'Firefox reports the connection of a document or a workspace that a navigation cut off as an error',
  },
  {
    // The same in WebKit: it writes an error when the page itself closes a connection that is not open yet, as the page
    // of a document does when it is left at once. What the server refuses or the network loses, it says in other words
    // ("Unexpected response code", "The network connection was lost."), which stay caught.
    pattern: /^WebSocket connection to 'wss?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/v1\/orgs\/[\w-]+\/(?:collab|workspaces\/[\w-]+\/rpc)\?[^\s']+' failed: WebSocket is closed before the connection is established\.$/,
    reason: 'WebKit reports the connection of a document or a workspace that the page closed before it was open as an error',
  },
  {
    // The same in WebKit, in its words for a cancelled `fetch` above: an event stream of the app that a navigation
    // cut off (a test opening the next page while the last one still listened) is reported as an uncaught
    // "EventSource cannot load … due to access control checks", although the stream is same-origin and the next page
    // opens its own. WebKit writes "due to access control checks" only for an access-control error; a stream the
    // server refuses with an error status is reported in other words and stays caught. Only the web app's /api/v1/
    // (WebKit writes the address as `http: /localhost:5180/…`).
    pattern: /^EventSource cannot load https?: ?\/{1,2}(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/v1\/\S+ due to access control checks\.$/,
    reason: 'WebKit reports an app event stream that a navigation cut off as an access control error',
  },
  {
    // Playwright's own Firefox instrumentation (Juggler) logs a cancelled load of its worker script into the page's
    // console when a page or worker goes away mid-load. It is not the app's code: only that file under chrome://juggler/.
    pattern: /^\[JavaScript Error: "NS_BINDING_ABORTED: ?" \{file: "chrome:\/\/juggler\/[^"]+" line: \d+\}\]$/,
    where: /^chrome:\/\/juggler\//,
    reason: 'Playwright\'s Firefox instrumentation (Juggler) logs a cancelled load of its own script',
  },
  {
    // The audio thread of a page (the capture of dictation and of a talk) that a navigation ends while it runs the
    // app's worklet: Firefox stops the script and writes this, without a place, also for a page of four lines that
    // does nothing else (tried in 155). An error of the page itself without a value (`throw undefined`, a promise
    // rejected with nothing) comes as an uncaught error without this wrapper and stays caught.
    pattern: /^\[JavaScript Error: "uncaught exception: undefined"\]$/,
    reason: 'Firefox reports the audio thread of a page that a navigation ended as an error without a value',
  },
  {
    // A font of the app still loading when the page navigates: Firefox reports the cut load as "download failed" with
    // status 2152398850 (0x804B0002, NS_BINDING_ABORTED), and the next page loads the font again. A font that is
    // missing or refused has another status and stays caught. Only the app's own origin.
    pattern: /^\[JavaScript Error: "downloadable font: download failed \(font-family: .+\): status=2152398850 source: https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\S+"(?: \{[^}]*\})?\]$/,
    reason: 'Firefox reports a font of the app that a navigation cancelled as a failed download',
  },
  {
    // Chromium fails the requests in flight whenever a network on this machine is added or taken off, and the e2e
    // stack does that all the time: each runner starts and stops behind RUN-09's egress gateway, whose Docker
    // networks come and go with the workspace (support/workspace.ts), in this test's organisation or in another
    // worker's. Chromium then logs each cut request as an error, although nothing in the app failed. A page that
    // breaks from it still fails the test's own checks, and a lazily loaded module that it cut short is still caught
    // ("Failed to fetch dynamically imported module"). Only this network error; a test that goes offline allows
    // OFFLINE_ERRORS as before. A request that had just been given an open connection, which the change closed, is
    // told ERR_SOCKET_NOT_CONNECTED (seen on the pages of two workers in the same moment).
    pattern: /^Failed to load resource: net::ERR_(?:NETWORK_CHANGED|SOCKET_NOT_CONNECTED)$/,
    reason: 'Chromium fails the requests in flight when another runner\'s Docker network comes or goes on the machine',
  },
  {
    // A person has at most five streams of notifications (platform-api's `STREAMS_PER_USER`), and the tests share the
    // test people: a file that looks at many pages side by side, beside another worker's tests, is a sixth browser of
    // the same owner. The page says nothing of it and asks again a minute later (`RATE_LIMITED_RETRY_MS`, which has
    // unit tests of its own). Only this answer of this one address.
    pattern: /^Failed to load resource: the server responded with a status of 429 \(Too Many Requests\)$/,
    where: /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/v1\/me\/notifications\/stream(?:\?|$)/,
    reason: 'a sixth browser of a test person at the same moment gets no stream of notifications',
  },
  {
    // WebKit's words for a request whose connection closed under it before any answer came: "Connection terminated
    // unexpectedly". In CI (20 Dec, combined download) it was the notifications count, a background read of the
    // shell, which the app read again 226 ms later (200); the dev server logged nothing, so the connection, not the
    // app, failed. A page that breaks from it still fails the test's own checks. Only the app's own /api/v1/
    // addresses.
    pattern: /^Failed to load resource: Connection terminated unexpectedly$/,
    where: /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/v1\//,
    reason: 'WebKit fails a request of the app whose connection closed before it was answered',
  },
  {
    // Playwright's own recorder: with a trace on (as in CI) it asks Chromium for each picture again whose bytes it did
    // not get, also for one the page shows from a file somebody chose (`blob:`, allowed by img-src). That second
    // request counts as a connection of the page, so connect-src refuses it. Chromium names no address for it. A
    // request of the app's own is reported with the page's address, and a second time as "Fetch API cannot load":
    // both stay caught.
    pattern: /^Connecting to 'blob:https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/[0-9a-f-]+' violates the following Content Security Policy directive: "connect-src [^"]*"\. The request has been blocked\.\s*$/,
    where: null,
    reason: 'Playwright\'s trace asks again for a picture the page shows from a chosen file, which connect-src refuses',
  },
  {
    // A signed-out visitor: the tab asks `GET /api/v1/me` once (WEB-03's session) and platform-api
    // answers 401, the normal signed-out answer. Chromium and WebKit report every 4xx response of a
    // page's request as an error of their own; the app logs nothing. Only this address and status.
    pattern: /^Failed to load resource: the server responded with a status of 401 \(Unauthorized\)$/,
    where: /^https?:\/\/[^/]+\/api\/v1\/me$/,
    reason: 'the browser reports the signed-out answer (401) of GET /api/v1/me',
  },
  {
    // Someone signed in for the first time (or after a terms change that asks for it) has not
    // accepted the legal documents: `GET /api/v1/me` answers 403 legal_not_accepted and the app
    // shows the acceptance screen (OPS-14). The browser reports the 403 itself; the app logs nothing.
    pattern: /^Failed to load resource: the server responded with a status of 403 \(Forbidden\)$/,
    where: /^https?:\/\/[^/]+\/api\/v1\/me$/,
    reason: 'the browser reports the 403 legal_not_accepted of GET /api/v1/me before the acceptance screen',
  },
]

/**
 * Only in a run with every part on (parts.ts). The number of what waits for a person is asked for in each of their organisations (CLI-8), and the tests
 * share the test people: the organisation of another worker's test, which has the list off because it is about it, refuses the question, and the page counts on
 * without it. A page does not ask its own organisation while that has no list (`useWaiting`): an ordinary run, where this stays an error, sees that.
 */
const WITH_EVERY_PART: typeof DEFAULT_CONSOLE_ALLOW = [{
  pattern: /^Failed to load resource: the server responded with a status of 403 \(Forbidden\)$/,
  where: /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/v1\/orgs\/[\w-]+\/work\/waiting$/,
  reason: 'the organisation of another worker\'s test has no list of all work',
}]

export type Pattern = string | RegExp

/**
 * What browsers log for the page's requests while the test holds the context offline (`context.setOffline(true)`):
 * Chromium names the network error; WebKit says "internal error" for each request it refused. Firefox logs nothing
 * but an event stream that it can not open again (`EVENTS_REFUSED`).
 * A test that goes offline allows these (`consoleGuard.allow(OFFLINE_ERRORS)`).
 */
export const OFFLINE_ERRORS = /net::ERR_INTERNET_DISCONNECTED|net::ERR_FAILED|net::ERR_NETWORK_CHANGED|^Failed to load resource: WebKit encountered an internal error$/

/**
 * A project's event stream that the server refuses, because the project is archived, the person lost it or has too many
 * open, or that has no connection or no server: Firefox says so in its own words, with the address in the sentence and without the
 * status (the others log the 403, the 404, the 429, the 502 or the network error). A test that allows one of these, or the
 * address, allows this too.
 */
const EVENTS_REFUSED = /^\[JavaScript Error: "Firefox can.t establish a connection to the server at (https?:\/\/[^"\s]+\/spec-projects\/[^/"\s]+\/events(?:\?[^"\s]*)?)\." /

/**
 * React's note about an error an error boundary caught ("The above error occurred in the <X> component" or "in one of
 * your React components", with the component stack). The browser reports that error right next to it, so the note
 * is allowed when the error beside it is: a boundary that caught an allowed error (a cancelled import) is not a
 * problem of its own, and the error of any other crash still fails the test.
 */
const REACT_BOUNDARY_NOTE = /^The above error occurred in (?:the <[^>]+> component|one of your React components):/

interface ConsoleMessageLike {
  type(): string
  text(): string
  location?(): { url?: string }
}

export interface ConsoleSource {
  on(event: 'console', listener: (message: ConsoleMessageLike) => void): unknown
  on(event: 'pageerror', listener: (error: Error) => void): unknown
  /** Where the page is. */
  url?(): string
}

interface RequestLike {
  url(): string
  method(): string
  postData?(): string | null
}

export interface RequestSource {
  on(event: 'request', listener: (request: RequestLike) => void): unknown
}

const REFUSALS = [...['403 (Forbidden)', '404 (Not Found)', '429 (Too Many Requests)', '502 (Bad Gateway)'].map(status => `Failed to load resource: the server responded with a status of ${status}`), 'Failed to load resource: net::ERR_INTERNET_DISCONNECTED', 'Failed to load resource: net::ERR_FAILED']

/** What the other browsers would have logged for Firefox's sentence about a refused event stream, and its address. */
function inOtherWords(text: string): string[] {
  const address = EVENTS_REFUSED.exec(text)?.[1]
  return address === undefined ? [] : [address, ...REFUSALS]
}

const NOT_FOUND = /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/
const FORBIDDEN = /^Failed to load resource: the server responded with a status of 403 \(Forbidden\)$/
/** The workspace that an address is about: in its path, or as a question (`?workspaceId=`). */
const WORKSPACE_OF_ADDRESS = /(?:\/workspaces\/|[?&]workspaceId=)([\w-]+)(?:[/?&]|$)/
/** The workspaces, and the organisation, that are taken away at the end of a test. Its page is still open then, and asks about what it shows until it is closed. */
const takenAway = new Set<string>()
export const noteTakenAway = (id: string): void => { takenAway.add(id) }
/** `workbench.fileError.connection`: what a call says that was on its way to the workspace when its connection ended. */
export const CUT_OFF = 'The connection to the workspace was interrupted. Try again in a moment.'
const ORG_OF_ADDRESS = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/v1\/orgs\/([\w-]+)(?:[/?]|$)/

const matches = (pattern: Pattern, text: string): boolean => (typeof pattern === 'string' ? text.includes(pattern) : pattern.test(text))

export interface ConsoleProblem {
  kind: 'console.error' | 'uncaught'
  text: string
  /** The script that logged it, when the browser says. */
  where?: string
}

const looked = new WeakSet<object>()
/**
 * From here on no guard notes an answer that this page is refused: its test has ended, and a program looks at it (`looksAtEnd`). Meanwhile the
 * page goes on asking, for half a minute and more, also for what the test has just deleted. An error of its own is noted as before.
 */
export const isOnlyLookedAt = (page: object): void => void looked.add(page)

export class ConsoleGuard {
  private readonly allowed: Pattern[] = DEFAULT_CONSOLE_ALLOW.filter(a => a.where === undefined).map(a => a.pattern)
  /** Default notes that are allowed only about one address, or about none: text and address must both match. */
  private readonly allowedAt = [...DEFAULT_CONSOLE_ALLOW.filter(a => a.where !== undefined), ...(partsOn().length > 0 ? WITH_EVERY_PART : [])]
  /** Every problem seen, allowed or not, for the test's own checks. */
  readonly seen: ConsoleProblem[] = []

  /**
   * `orgsGone`: the organisations that other tests of the run have deleted. The tests sign in as the same few people, and a page
   * such as the account or the home asks about every organisation of its person, or opens the one that the person used last. When another test
   * deletes that one in this moment, the answer is 404, and nothing is wrong with the page.
   * `orgsOfOthers`: those that other tests have made. Such a test may shut its own to everybody, its owner too: a key of the customer that is
   * away, a list of addresses, a sign-in of the company. Then the answer is 403.
   */
  constructor(private readonly orgsGone: () => ReadonlySet<string> = () => new Set(), private readonly orgsOfOthers: () => ReadonlySet<string> = () => new Set()) {}

  attach(source: ConsoleSource): this {
    // The page of a workspace that the test deletes had asked it something a moment before, and gets no answer any more
    const isAtTakenAway = (): boolean => takenAway.has(WORKSPACE_OF_ADDRESS.exec(source.url?.() ?? '')?.[1] ?? '')
    source.on('console', (message) => {
      if (this.isResting || message.type() !== 'error' || (looked.has(source) && message.text().startsWith('Failed to load resource'))) return
      const where = message.location?.()?.url || undefined
      // From the moment on in which the test itself deletes the workspace or the organisation, and not before. While it is being deleted it
      // may still be found, and some questions about it are refused
      if ((NOT_FOUND.test(message.text()) || FORBIDDEN.test(message.text())) && [WORKSPACE_OF_ADDRESS, ORG_OF_ADDRESS].some(of => takenAway.has(of.exec(where ?? '')?.[1] ?? ''))) return
      if (message.text().includes(`Error: ${CUT_OFF}`) && isAtTakenAway()) return
      this.seen.push({ kind: 'console.error', text: message.text(), ...(where ? { where } : {}) })
    })
    source.on('pageerror', (error) => {
      if (this.isResting) return
      if (error.message === CUT_OFF && isAtTakenAway()) return
      this.seen.push({ kind: 'uncaught', text: error.name && error.name !== 'Error' ? `${error.name}: ${error.message}` : error.message })
    })
    return this
  }

  private isResting = false
  /** The test closes the page now: its connections end before it does, and what it says of that is no fault of the app. What it said before still counts. */
  rest(): void {
    this.isResting = true
  }

  /**
   * Lets messages that contain this text (or match this expression) through, for this test only. A
   * pattern also matches the address a message is about (`where`: a resource that failed to load).
   */
  allow(pattern: Pattern): void {
    this.allowed.push(pattern)
  }

  /** The problems no allowed pattern covers. */
  problems(): ConsoleProblem[] {
    let gone: ReadonlySet<string> | undefined
    let others: ReadonlySet<string> | undefined
    const isOfOtherTest = (p: ConsoleProblem) => {
      const orgId = ORG_OF_ADDRESS.exec(p.where ?? '')?.[1]
      if (orgId === undefined) return false
      return (NOT_FOUND.test(p.text) && (gone ??= this.orgsGone()).has(orgId)) || (FORBIDDEN.test(p.text) && (others ??= this.orgsOfOthers()).has(orgId))
    }
    const isAllowed = (p: ConsoleProblem) =>
      [p.text, ...(p.where === undefined ? [] : [p.where]), ...inOtherWords(p.text)].some(text => this.allowed.some(a => matches(a, text)))
      || this.allowedAt.some(a => a.pattern.test(p.text) && (a.where ? p.where !== undefined && a.where.test(p.where) : p.where === undefined))
      || isOfOtherTest(p)
    const isNote = (p: ConsoleProblem) => p.kind === 'console.error' && REACT_BOUNDARY_NOTE.test(p.text)
    // React's note goes with the error next to it: WebKit reports that error first, Firefox after the note
    const errorAllowed = (i: number | undefined) => i !== undefined && i >= 0 && i < this.seen.length && isAllowed(this.seen[i]!)
    const neighbour = (i: number, step: 1 | -1): number | undefined => {
      for (let j = i + step; j >= 0 && j < this.seen.length; j += step) if (!isNote(this.seen[j]!)) return j
      return undefined
    }
    return this.seen.filter((p, i) => {
      if (isAllowed(p)) return false
      if (isNote(p)) return !errorAllowed(neighbour(i, -1)) && !errorAllowed(neighbour(i, 1))
      return true
    })
  }

  /** Throws naming every problem that was not allowed. */
  check(): void {
    const problems = this.problems()
    if (problems.length === 0) return
    const lines = problems.map(p => `  - ${p.kind}: ${p.text.slice(0, 500)}${p.where ? ` (${p.where})` : ''}`)
    throw new Error(`consoleGuard: the page logged ${problems.length === 1 ? 'an error' : `${problems.length} errors`} this test does not allow (consoleGuard.allow(<text or RegExp>) if one is expected):\n${lines.join('\n')}`)
  }
}

export class RequestGuard {
  private readonly allowedOrigins: Set<string>
  /** Every request, in order: `METHOD url`. */
  readonly requests: string[] = []
  private readonly outside: string[] = []
  private readonly unseen: string[] = []

  /** `allowed`: origins (or addresses, whose origin is taken) every test may reach. */
  constructor(allowed: readonly string[]) {
    this.allowedOrigins = new Set(allowed.map(originOf))
  }

  attach(source: RequestSource): this {
    source.on('request', (request) => {
      const url = request.url()
      this.requests.push(`${request.method()} ${url}`)
      if (!this.isAllowed(url)) this.outside.push(url)
      if (savesSigns(request)) this.unseen.push(`${request.method()} ${url}`)
    })
    return this
  }

  /** Lets this test reach another origin (an address is reduced to its origin). */
  allow(originOrUrl: string): void {
    this.allowedOrigins.add(originOf(originOrUrl))
  }

  isAllowed(url: string): boolean {
    // the last one opens the desktop app: it leaves the browser, not the machine
    if (/^(data|blob|about|chrome|chrome-extension|moz-extension|resource|nexgilecode):/i.test(url)) return true
    try {
      return this.allowedOrigins.has(originOf(url))
    } catch {
      return false
    }
  }

  /** Requests to an origin this test does not allow, checked again against later `allow` calls. */
  refused(): string[] {
    return this.outside.filter(url => !this.isAllowed(url))
  }

  /** Throws naming every request that saves the signs around a name: also for the page of another person of the test, which may go where it likes. */
  checkSigns(): void {
    if (this.unseen.length === 0) return
    throw new Error(`requestGuard: the page sent a name with the signs that hold it in its place on the screen (U+2068, U+2069). Nobody sees them, and they are saved with it. A text that is saved stands in SAVED of apps/web/src/names-in-place.ts:\n${[...new Set(this.unseen)].map(one => `  - ${one}`).join('\n')}`)
  }

  /** Throws naming every request outside the allowed origins, and every one that saves the signs around a name. */
  check(): void {
    this.checkSigns()
    const refused = [...new Set(this.refused())]
    if (refused.length === 0) return
    const origins = [...new Set(refused.map(url => { try { return originOf(url) } catch { return url } }))]
    throw new Error(`requestGuard: the page requested ${origins.join(', ')}, which ${origins.length === 1 ? 'is' : 'are'} not the web app, the frames origin, the development sign-in, a stack origin or an origin this test allows (requestGuard.allow(<origin>) if it is on purpose):\n${refused.slice(0, 20).map(u => `  - ${u.slice(0, 300)}`).join('\n')}${refused.length > 20 ? `\n  … and ${refused.length - 20} more` : ''}`)
  }
}

/** A policy violation a page reported (`securitypolicyviolation`, WEB-10). */
export interface CspViolation {
  /** `effectiveDirective` (`script-src-elem`, `connect-src`, …). */
  directive: string
  /** `blockedURI`: an address, or `inline`, `eval`, `wasm-eval`. */
  blocked: string
  /** The script that caused it, when the browser says. */
  source?: string
  /** The first characters of an inline script or eval, when the browser gives them. */
  sample?: string
  /** The document that reported it. */
  page: string
  disposition?: string
}

/** The binding the listener reports through (`context.exposeBinding`). */
export const CSP_VIOLATION_BINDING = '__nexgileCspViolation'

/** Runs first in every document of the context (`addInitScript`): passes each violation on. */
export const CSP_LISTENER_SCRIPT = `(() => {
  document.addEventListener('securitypolicyviolation', (event) => {
    try {
      const report = window[${JSON.stringify(CSP_VIOLATION_BINDING)}]
      if (typeof report === 'function') report({
        directive: event.effectiveDirective || event.violatedDirective || '',
        blocked: event.blockedURI || '',
        source: event.sourceFile || undefined,
        sample: event.sample || undefined,
        page: location.href,
        disposition: event.disposition,
      })
    } catch (e) {}
  }, true)
})()`

/**
 * Playwright's own recorder: with a trace on (as in CI) it asks once more for a picture that the page shows from bytes it has
 * (`blob:`, allowed by img-src), and connect-src refuses that (`DEFAULT_CONSOLE_ALLOW` has the same report in the console's words).
 * Chromium names no script for it. It names the one of a request of the app's own, so that stays caught.
 */
const isOfTheRecorder = ({ directive, blocked, source }: CspViolation): boolean => directive === 'connect-src' && blocked === 'blob' && !source

export interface CspSource {
  exposeBinding(name: string, callback: (source: unknown, violation: CspViolation) => void): Promise<unknown>
  addInitScript(script: string): Promise<unknown>
}

/**
 * Fails the test on any policy violation of a web app document (WEB-10's "zero violations"): every
 * browser reports them the same way, unlike their console messages. Violations inside an artifact
 * frame (the frames origin, WEB-13) are kept in `seen` but are the frame's own policy at work.
 */
export class CspGuard {
  readonly seen: CspViolation[] = []
  private readonly allowed: Pattern[] = []

  constructor(private readonly appOrigin: string) {}

  async attach(source: CspSource): Promise<this> {
    await source.exposeBinding(CSP_VIOLATION_BINDING, (_source, violation) => {
      this.seen.push(violation)
    })
    await source.addInitScript(CSP_LISTENER_SCRIPT)
    return this
  }

  /** Lets a violation through for this test: matched against `directive blocked`. */
  allow(pattern: Pattern): void {
    this.allowed.push(pattern)
  }

  /** The app's own violations that no allowed pattern covers. */
  problems(): CspViolation[] {
    return this.seen.filter(v => {
      if (isOfTheRecorder(v)) return false
      let origin: string
      try {
        origin = new URL(v.page).origin
      } catch {
        origin = ''
      }
      return origin === this.appOrigin && !this.allowed.some(a => matches(a, `${v.directive} ${v.blocked}`))
    })
  }

  check(): void {
    const problems = this.problems()
    if (problems.length === 0) return
    const lines = problems.slice(0, 20).map(v => `  - ${v.directive} blocked ${v.blocked || '(nothing named)'}${v.source ? ` (from ${v.source})` : ''}${v.sample ? `: ${v.sample.slice(0, 80)}` : ''} on ${v.page}`)
    throw new Error(`cspGuard: the web app broke its own Content-Security-Policy ${problems.length === 1 ? 'once' : `${problems.length} times`} (cspGuard.allow(<text or RegExp>) if one is expected):\n${lines.join('\n')}`)
  }
}
