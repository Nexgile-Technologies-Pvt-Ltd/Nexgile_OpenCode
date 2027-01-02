/**
 * WEB-11 step 3: the console and request guards, with stand-in pages (the e2e harness checks them
 * in the three browsers). A console error or uncaught exception fails with its text; an allowed one
 * passes; WebKit's viewport note is allowed everywhere; a request to another site fails naming the
 * origin and the address; allowed origins, the web app's WebSocket and data: or blob: addresses pass.
 */
import { describe, expect, it } from 'bun:test'
import { EventEmitter } from 'node:events'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { ConsoleGuard, CSP_LISTENER_SCRIPT, CSP_VIOLATION_BINDING, CspGuard, CUT_OFF, DEFAULT_CONSOLE_ALLOW, defaultAllowedOrigins, isOnlyLookedAt, NIGHTLY_GITHUB_ORIGINS, noteTakenAway, OFFLINE_ERRORS, RequestGuard, type CspViolation, type Pattern } from '../guards.ts'
import { stackFromEnv } from '../stack.ts'

const message = (type: string, text: string, url?: string) => ({ type: () => type, text: () => text, location: () => ({ url }) })
const request = (url: string, method = 'GET') => ({ url: () => url, method: () => method })

function page(): EventEmitter & { on: any } {
  return new EventEmitter() as EventEmitter & { on: any }
}

describe('ConsoleGuard', () => {
  it('a page that is only looked at after its test may be refused what the test deleted, and its own errors count', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const refused = message('error', 'Failed to load resource: the server responded with a status of 404 (Not Found)', 'http://localhost:5180/api/v1/orgs/o/spec-projects/p/specs')
    p.emit('console', refused)
    isOnlyLookedAt(p)
    p.emit('console', refused)
    p.emit('console', message('error', 'the page is broken'))
    p.emit('pageerror', new Error('so is this'))
    expect(guard.problems().map(({ text }) => text)).toEqual([refused.text(), 'the page is broken', 'so is this'])
  })

  it('a 404 about the workspace that the test takes away at its end is no mistake of the page; one from before that, and every other answer, is', () => {
    const NOT_FOUND = 'Failed to load resource: the server responded with a status of 404 (Not Found)'
    const at = (workspaceId: string, rest = '/shared-chats/270101-calm-river') => `http://localhost:5180/api/v1/orgs/o/workspaces/${workspaceId}${rest}`
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', NOT_FOUND, at('ws-1')))
    noteTakenAway('ws-1')
    for (const rest of ['/shared-chats/270101-calm-river', '', '?with=all']) p.emit('console', message('error', NOT_FOUND, at('ws-1', rest)))
    p.emit('console', message('error', 'Failed to load resource: the server responded with a status of 403 (Forbidden)', at('ws-1', '/previews')))
    const asked = (id: string) => `http://localhost:5180/api/v1/orgs/o/budgets/mine/chat?workspaceId=${id}&threadId=thr_1`
    p.emit('console', message('error', NOT_FOUND, asked('ws-1')))
    const BROKEN = 'Failed to load resource: the server responded with a status of 500 (Internal Server Error)'
    for (const [text, url] of [[NOT_FOUND, at('ws-12')], [BROKEN, at('ws-1')]] as const) p.emit('console', message('error', text, url))
    expect(guard.problems().map(({ text, where }) => [text, where])).toEqual([[NOT_FOUND, at('ws-1')], [NOT_FOUND, at('ws-12')], [BROKEN, at('ws-1')]])
  })

  it('what a page says while the test closes it does not count, and what it said before does', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', 'the page is broken'))
    guard.rest()
    p.emit('console', message('error', `Failed to open the session browser: Error: ${CUT_OFF}`))
    p.emit('pageerror', new Error(CUT_OFF))
    expect(guard.problems().map(({ text }) => text)).toEqual(['the page is broken'])
  })

  it('what a page had asked a workspace a moment before the test deletes it gets no answer; a connection that ends at another time counts', () => {
    const p = Object.assign(page(), { url: () => 'http://localhost:5180/orgs/o/workspaces/ws-7/shared-chats/270101-calm-river' })
    const guard = new ConsoleGuard().attach(p)
    const opening = `[BrowserDock] Failed to open the session browser: Error: ${CUT_OFF}\n    at onDisconnect`
    const cutOff = () => {
      p.emit('pageerror', new Error(CUT_OFF))
      p.emit('console', message('error', opening))
    }
    cutOff()
    noteTakenAway('ws-7')
    cutOff()
    p.emit('pageerror', new Error('x is undefined'))
    expect(guard.problems().map(({ text }) => text)).toEqual([CUT_OFF, opening, 'x is undefined'])
    expect(CUT_OFF).toBe(en['workbench.fileError.connection'])
  })

  it('a 404 about the organisation of the test itself counts until the test takes it away', () => {
    const NOT_FOUND = 'Failed to load resource: the server responded with a status of 404 (Not Found)'
    const at = (orgId: string) => `http://localhost:5180/api/v1/orgs/${orgId}/flags`
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', NOT_FOUND, at('org-7')))
    noteTakenAway('org-7')
    for (const id of ['org-7', 'org-71']) p.emit('console', message('error', NOT_FOUND, at(id)))
    expect(guard.problems().map(({ where }) => where)).toEqual([at('org-7'), at('org-71')])
  })

  it('a 404 about an organisation that another test deleted is no mistake of the page; every other 404 is', () => {
    const NOT_FOUND = 'Failed to load resource: the server responded with a status of 404 (Not Found)'
    const at = (orgId: string, rest = '/flags') => `http://localhost:5180/api/v1/orgs/${orgId}${rest}`
    const p = page()
    const guard = new ConsoleGuard(() => new Set(['gone-1', 'gone-2'])).attach(p)
    for (const rest of ['/flags', '/home?as=me', '', '?with=all']) p.emit('console', message('error', NOT_FOUND, at('gone-1', rest)))
    p.emit('console', message('error', NOT_FOUND, at('gone-2', '/setup')))
    expect(guard.problems()).toEqual([])
    const wrong: Array<[string, string | undefined]> = [
      [NOT_FOUND, at('own')],
      [NOT_FOUND, at('gone-12')],
      [NOT_FOUND, 'http://localhost:5180/assets/gone-1.js'],
      [NOT_FOUND, 'https://elsewhere.test/api/v1/orgs/gone-1/flags'],
      [NOT_FOUND, undefined],
      ['Failed to load resource: the server responded with a status of 500 (Internal Server Error)', at('gone-1')],
      ['Something broke', at('gone-1')],
    ]
    for (const [text, url] of wrong) p.emit('console', message('error', text, url))
    expect(guard.problems().map(({ text, where }) => [text, where])).toEqual(wrong)
    // without the list, as in a test of its own, nothing is let through
    const alone = new ConsoleGuard().attach(p)
    p.emit('console', message('error', NOT_FOUND, at('gone-1')))
    expect(alone.problems()).toHaveLength(1)
  })

  it('a 403 about an organisation that another test made is no mistake of the page: that test may have shut it; every other 403 is', () => {
    const SHUT = 'Failed to load resource: the server responded with a status of 403 (Forbidden)'
    const at = (orgId: string) => `http://localhost:5180/api/v1/orgs/${orgId}/flags`
    const p = page()
    const guard = new ConsoleGuard(() => new Set(['gone']), () => new Set(['theirs'])).attach(p)
    p.emit('console', message('error', SHUT, at('theirs')))
    expect(guard.problems()).toEqual([])
    const wrong: Array<[string, string]> = [
      [SHUT, at('own')],
      [SHUT, at('gone')],
      [SHUT, 'http://localhost:5180/api/v1/me/flags'],
      ['Failed to load resource: the server responded with a status of 404 (Not Found)', at('theirs')],
      ['Failed to load resource: the server responded with a status of 500 (Internal Server Error)', at('theirs')],
    ]
    for (const [text, url] of wrong) p.emit('console', message('error', text, url))
    expect(guard.problems().map(({ text, where }) => [text, where!])).toEqual(wrong)
  })

  it('with every part on, the list of all work may be refused by an organisation of another test, and nothing else may; in an ordinary run not even that', () => {
    const REFUSED = 'Failed to load resource: the server responded with a status of 403 (Forbidden)'
    const at = (rest: string) => `http://localhost:5180/api/v1/orgs/01a2d17a-e263-7198-9125-2334051d6e14${rest}`
    const seenBy = (parts: string | undefined) => {
      if (parts === undefined) delete process.env.NEXGILE_TEST_PARTS_ON
      else process.env.NEXGILE_TEST_PARTS_ON = parts
      try {
        const p = page()
        const guard = new ConsoleGuard().attach(p)
        for (const rest of ['/work/waiting', '/work', '/work/waiting/more']) p.emit('console', message('error', REFUSED, at(rest)))
        return guard.problems().map(({ where }) => where)
      } finally {
        delete process.env.NEXGILE_TEST_PARTS_ON
      }
    }
    expect(seenBy('cloud.handoff cloud.beta')).toEqual([at('/work'), at('/work/waiting/more')])
    expect(seenBy(undefined)).toHaveLength(3)
  })

  it('fails on a console.error and an uncaught exception, naming each', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('log', 'just a log'))
    p.emit('console', message('warning', 'a warning'))
    p.emit('console', message('error', 'Something broke', 'http://localhost:5180/src/app.tsx'))
    p.emit('pageerror', new TypeError('x is undefined'))
    p.emit('pageerror', new Error('Unhandled promise rejection: nope'))
    expect(guard.problems().map(x => `${x.kind}: ${x.text}`)).toEqual(['console.error: Something broke', 'uncaught: TypeError: x is undefined', 'uncaught: Unhandled promise rejection: nope'])
    expect(() => guard.check()).toThrow('consoleGuard: the page logged 3 errors this test does not allow')
    try {
      guard.check()
    } catch (error) {
      const text = (error as Error).message
      expect(text).toContain('console.error: Something broke (http://localhost:5180/src/app.tsx)')
      expect(text).toContain('uncaught: TypeError: x is undefined')
    }
  })

  it('passes what the test allows, by text, expression or the address it names', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', 'an expected failure: 409'))
    p.emit('console', message('error', 'Failed to load resource: net::ERR_FAILED', 'https://example.com/allowed'))
    p.emit('console', message('error', 'Code 42 happened'))
    guard.allow('expected failure')
    guard.allow('https://example.com/allowed')
    guard.allow(/^Code \d+ happened$/)
    expect(guard.problems()).toEqual([])
    expect(() => guard.check()).not.toThrow()
    expect(guard.seen).toHaveLength(3)
  })

  it('allows the browser\'s note about the signed-out 401 of GET /api/v1/me, and only that one', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const note = 'Failed to load resource: the server responded with a status of 401 (Unauthorized)'
    p.emit('console', message('error', note, 'http://localhost:5180/api/v1/me'))
    expect(guard.problems()).toEqual([])
    // Another address, another status, or the app's own words about it still fail
    p.emit('console', message('error', note, 'http://localhost:5180/api/v1/me/sessions'))
    p.emit('console', message('error', 'Failed to load resource: the server responded with a status of 500 (Internal Server Error)', 'http://localhost:5180/api/v1/me'))
    p.emit('console', message('error', '401 from /api/v1/me'))
    expect(guard.problems()).toHaveLength(3)
  })

  it('allows the browser\'s note about the 403 of GET /api/v1/me before the acceptance screen (OPS-14), and only there', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const note = 'Failed to load resource: the server responded with a status of 403 (Forbidden)'
    p.emit('console', message('error', note, 'http://localhost:5180/api/v1/me'))
    expect(guard.problems()).toEqual([])
    // A 403 of another route is still a problem
    p.emit('console', message('error', note, 'http://localhost:5180/api/v1/orgs'))
    expect(guard.problems()).toHaveLength(1)
  })

  it('allows WebKit\'s report of a cancelled same-origin platform call, not of another site', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('pageerror', new Error('Fetch API cannot load http://localhost:5180/api/v1/me due to access control checks.'))
    p.emit('pageerror', new Error('Fetch API cannot load http: /localhost:5180/api/v1/me/current-org due to access control checks.'))
    p.emit('console', message('error', 'Fetch API cannot load http://localhost:5180/assets/cedar_wasm_bg-BZ3oLoQZ.wasm due to access control checks.'))
    p.emit('pageerror', new Error('Fetch API cannot load http: /localhost:5180/ due to access control checks.'))
    p.emit('pageerror', new Error('Fetch API cannot load http: /localhost:5180/assets/specs-rule-why-CgW-e2la.js due to access control checks.'))
    expect(guard.problems()).toEqual([])
    p.emit('pageerror', new Error('Fetch API cannot load https://evil.example/ due to access control checks.'))
    p.emit('pageerror', new Error('Fetch API cannot load https://evil.example/assets/x.wasm due to access control checks.'))
    p.emit('pageerror', new Error('Fetch API cannot load https://evil.example/api/v1/me due to access control checks.'))
    p.emit('pageerror', new Error('Fetch API cannot load http://localhost:5180/data/app.js due to access control checks.'))
    p.emit('pageerror', new Error('Fetch API cannot load https://evil.example/assets/app.js due to access control checks.'))
    p.emit('console', message('error', 'Failed to load resource: the server responded with a status of 404 (Not Found)'))
    expect(guard.problems()).toHaveLength(6)
  })

  it('allows Firefox\'s report of a lazily loaded app module a navigation cancelled, not of another site\'s or another error', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const cancelled = (url: string) => Object.assign(new TypeError(`error loading dynamically imported module: ${url}`), { name: 'TypeError' })
    p.emit('pageerror', cancelled('http://localhost:5180/pages/SignInPage.tsx'))
    p.emit('pageerror', cancelled('http://127.0.0.1:5180/settings/format.ts'))
    expect(guard.problems()).toEqual([])
    p.emit('pageerror', cancelled('https://evil.example/x.js'))
    // Chromium's words for an import that really failed
    p.emit('pageerror', Object.assign(new TypeError('Failed to fetch dynamically imported module: http://localhost:5180/pages/SignInPage.tsx'), { name: 'TypeError' }))
    p.emit('pageerror', new TypeError('error loading dynamically imported module: http://localhost:5180/x.ts and then the app threw'))
    expect(guard.problems()).toHaveLength(3)
  })

  it('allows Firefox\'s report of an app event stream a navigation cut off, not of another site or another error', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const cut = (url: string, file = 'http://localhost:5180/@fs/repo/packages/spec-editor/src/collab/events.ts') =>
      message('error', `[JavaScript Error: "The connection to ${url} was interrupted while the page was loading." {file: "${file}" line: 54}]`, file)
    p.emit('console', cut('http://localhost:5180/api/v1/orgs/01a2/spec-projects/01a3/events'))
    p.emit('console', cut('http://127.0.0.1:5180/api/v1/me/notifications/stream'))
    expect(guard.problems()).toEqual([])
    p.emit('console', cut('https://evil.example/api/v1/stream'))
    p.emit('console', cut('http://localhost:5180/other/stream'))
    p.emit('console', message('error', '[JavaScript Error: "The connection to http://localhost:5180/api/v1/x was reset." {file: "x" line: 1}]'))
    expect(guard.problems()).toHaveLength(3)
  })

  it('takes Firefox\'s words for an event stream of a project that did not open as the 403, 404, 502 or network error that the others log', () => {
    const refused = (path: string) => message('error', `[JavaScript Error: "Firefox can’t establish a connection to the server at http://localhost:5180/api/v1/orgs/01a2/${path}." {file: "http://localhost:5180/assets/events-D8sxp55u.js" line: 1}]`, 'http://localhost:5180/assets/events-D8sxp55u.js')
    const left = (allow: Pattern | null, path = 'spec-projects/01a3/events?lastEventId=7') => {
      const p = page()
      const guard = new ConsoleGuard().attach(p)
      if (allow) guard.allow(allow)
      p.emit('console', refused(path))
      return guard.problems().length
    }
    for (const allow of [/status of 404/, /status of 429/, /502/, /ERR_FAILED/, /status of (403|404)/, 'status of 403', OFFLINE_ERRORS, /\/spec-projects\/[^/]+\/(design-documents|events)(\?|$)/]) expect([String(allow), left(allow)]).toEqual([String(allow), 0])
    for (const allow of [null, /status of (409|500)/, /\/design-documents$/]) expect([String(allow), left(allow)]).toEqual([String(allow), 1])
    expect(left(/status of 404/, 'spec-projects/01a3/files')).toBe(1)
    expect(left(OFFLINE_ERRORS, 'spec-projects/01a3/files')).toBe(1)
  })

  it('allows Firefox\'s report of a document\'s connection a navigation cut off, not of another connection or another error', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const file = 'http://localhost:5180/specs/editor/useCollabDocument.ts'
    const said = (words: string) => message('error', `[JavaScript Error: "${words}" {file: "${file}" line: 81}]`, file)
    // as Firefox wrote them in Cloud CI run 52044880574 (specs-knowledge-notes.e2e.ts:181)
    const address = 'ws://localhost:5180/api/v1/orgs/01a2b668-308e-7328-8737-f1883f648fdb/collab?ticket=M-Hf7z_x&documentId=01a2b668-7bf4-7590-8fa1-660837f3b3ea'
    p.emit('console', said(`Firefox can’t establish a connection to the server at ${address}.`))
    p.emit('console', said(`The connection to ${address} was interrupted while the page was loading.`))
    p.emit('console', said(`The connection to ${address.replace('collab?', 'workspaces/01a2d1fe-7ba8-7657-833d-5a2e1507a8ac/rpc?')} was interrupted while the page was loading.`))
    expect(guard.problems()).toEqual([])
    p.emit('console', said(`Firefox can’t establish a connection to the server at ${address.replace('localhost:5180', 'evil.example')}.`))
    p.emit('console', said(`Firefox can’t establish a connection to the server at ${address.replace('collab?', 'terminal?')}.`))
    p.emit('console', message('error', `WebSocket connection to '${address}' failed: Error during WebSocket handshake: Unexpected response code: 403`, file))
    expect(guard.problems()).toHaveLength(3)
  })

  it('allows WebKit\'s report of a document\'s connection that its page closed before it was open, not of one that was refused or lost', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const address = 'ws://localhost:5180/api/v1/orgs/01a2c2b8-cbbc-7100-97f8-15a6ce91ca88/collab?ticket=6sT6ojHyCBQ5V-3YowQo&documentId=01a2c2b8-eac4-709e-9584-fb6bd6636a46'
    const said = (words: string, to = address) => message('error', `WebSocket connection to '${to}' failed: ${words}`)
    const closed = 'WebSocket is closed before the connection is established.'
    p.emit('console', said(closed))
    expect(guard.problems()).toEqual([])
    p.emit('console', said('Unexpected response code: 403'))
    p.emit('console', said('The network connection was lost.'))
    p.emit('console', said(closed, address.replace('localhost:5180', 'evil.example')))
    p.emit('console', said(closed, address.replace('collab?', 'terminal?')))
    expect(guard.problems()).toHaveLength(4)
  })

  it('allows WebKit\'s report of an app event stream a navigation cut off, not of another site or another error (#829)', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const cut = (url: string) => new Error(`EventSource cannot load ${url} due to access control checks.`)
    // as WebKit wrote it in Cloud CI run 50561286389 (specs-features.e2e.ts:85) and 50556246796 (specs-design-registry.e2e.ts:227)
    p.emit('pageerror', cut('http: /localhost:5180/api/v1/orgs/01a29143-40df-7298-934c-c70c01cb7c55/spec-projects/01a29143-6f37-7672-a5c0-1bc68180dbe4/events'))
    p.emit('pageerror', cut('http://127.0.0.1:5180/api/v1/me/notifications/stream'))
    expect(guard.problems()).toEqual([])
    p.emit('pageerror', cut('https://evil.example/api/v1/orgs/01a2/spec-projects/01a3/events'))
    p.emit('pageerror', cut('http://localhost:5180/other/events'))
    p.emit('pageerror', new Error('EventSource cannot load http://localhost:5180/api/v1/orgs/01a2/spec-projects/01a3/events. The server responded with a status of 500.'))
    p.emit('pageerror', new Error('EventSource cannot load http://localhost:5180/api/v1/x due to access control checks. And then the app threw'))
    expect(guard.problems()).toHaveLength(4)
  })

  it('allows the cancelled load Playwright\'s Firefox instrumentation logs, only from its own chrome:// file', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const juggler = 'chrome://juggler/content/content/WorkerMain.js'
    p.emit('console', message('error', `[JavaScript Error: "NS_BINDING_ABORTED: " {file: "${juggler}" line: 6}]`, juggler))
    expect(guard.problems()).toEqual([])
    // the same words from the app's own code, or another error of the instrumentation, still fail
    p.emit('console', message('error', '[JavaScript Error: "NS_BINDING_ABORTED: " {file: "http://localhost:5180/src/main.tsx" line: 6}]', 'http://localhost:5180/src/main.tsx'))
    p.emit('console', message('error', `[JavaScript Error: "TypeError: x is undefined" {file: "${juggler}" line: 6}]`, juggler))
    expect(guard.problems()).toHaveLength(2)
  })

  it('allows Firefox\'s report of an audio thread that a navigation ended, not an error of the page without a value', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', '[JavaScript Error: "uncaught exception: undefined"]'))
    expect(guard.problems()).toEqual([])
    // what the page throws itself, and an exception with a value or a place, still fail
    p.emit('pageerror', new Error('uncaught exception: undefined'))
    p.emit('console', message('error', '[JavaScript Error: "uncaught exception: 7"]'))
    p.emit('console', message('error', '[JavaScript Error: "uncaught exception: undefined" {file: "http://localhost:5180/assets/a.js" line: 6}]'))
    expect(guard.problems()).toHaveLength(3)
  })

  it('allows Firefox\'s report of a font of the app that a navigation cancelled, not of one that failed', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const font = (status: number, source: string) => `[JavaScript Error: "downloadable font: download failed (font-family: "JetBrains Mono" style:normal weight:400 width:100 src index:0): status=${status} source: ${source}"]`
    const own = 'http://localhost:5180/@fs/repo/node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2'
    p.emit('console', message('error', font(2152398850, own)))
    expect(guard.problems()).toEqual([])
    // a font that is not there (another status), and one of another site, still fail
    p.emit('console', message('error', font(2147746065, own)))
    p.emit('console', message('error', font(2152398850, 'https://evil.example/x.woff2')))
    expect(guard.problems()).toHaveLength(2)
  })

  it('allows WebKit\'s report of a cancelled import of the app\'s own module, not another failure', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('pageerror', new TypeError('Importing a module script failed.'))
    p.emit('console', message('error', 'Cannot load http://localhost:5180/@fs/repo/packages/spec-model/src/ears.ts due to access control checks.', 'http://localhost:5180/@fs/repo/packages/spec-model/src/ears.ts'))
    p.emit('pageerror', new Error('Cannot load http: /localhost:5180/studio/code/check-worker.ts?worker_file&type=module due to access control checks.'))
    expect(guard.problems()).toEqual([])
    // another site, the cause of a real failure, or more words still fail
    p.emit('console', message('error', 'Cannot load https://evil.example/x.js due to access control checks.'))
    p.emit('console', message('error', 'Failed to load resource: the server responded with a status of 404 (Not Found)', 'http://localhost:5180/pages/AccountPage.tsx'))
    p.emit('pageerror', new TypeError('Importing a module script failed. And then the app threw'))
    expect(guard.problems()).toHaveLength(3)
  })

  it('takes React\'s error-boundary note with the error beside it: allowed next to an allowed one, else a problem', () => {
    const note = 'The above error occurred in one of your React components:\n\nLazy\nSignedInRoute@http://localhost:5180/shell/SignedInRoute.tsx:22:5'
    const allowedFirst = page()
    const one = new ConsoleGuard().attach(allowedFirst)
    allowedFirst.emit('pageerror', new TypeError('Importing a module script failed.'))
    allowedFirst.emit('pageerror', new TypeError('Importing a module script failed.'))
    allowedFirst.emit('console', message('error', note))
    allowedFirst.emit('console', message('error', 'The above error occurred in the <SignedInRoute> component:\n\nSignedInRoute@…'))
    expect(one.problems()).toEqual([])
    // after an error the test does not allow, the note fails with it
    const realFirst = page()
    const two = new ConsoleGuard().attach(realFirst)
    realFirst.emit('pageerror', new TypeError('Importing a module script failed.'))
    realFirst.emit('pageerror', new TypeError('x is undefined'))
    realFirst.emit('console', message('error', note))
    expect(two.problems().map(x => x.text.split('\n')[0])).toEqual(['TypeError: x is undefined', 'The above error occurred in one of your React components:'])
    // Firefox reports the note first and the error after it
    const firefoxOrder = page()
    const four = new ConsoleGuard().attach(firefoxOrder)
    firefoxOrder.emit('console', message('error', note))
    firefoxOrder.emit('pageerror', new TypeError('error loading dynamically imported module: http://localhost:5180/privacy/account-deleted.ts'))
    expect(four.problems()).toEqual([])
    const firefoxReal = page()
    const five = new ConsoleGuard().attach(firefoxReal)
    firefoxReal.emit('console', message('error', note))
    firefoxReal.emit('pageerror', new TypeError('x is undefined'))
    firefoxReal.emit('pageerror', new TypeError('error loading dynamically imported module: http://localhost:5180/privacy/account-deleted.ts'))
    expect(five.problems()).toHaveLength(2)
    // a note with no error beside it is a problem; a test may still allow it by its text
    const alone = page()
    const three = new ConsoleGuard().attach(alone)
    alone.emit('console', message('error', note))
    expect(three.problems()).toHaveLength(1)
    three.allow(/^The above error occurred/)
    expect(three.problems()).toEqual([])
  })

  it('allows Chromium\'s note about a request a network change cut off, not the module import it broke or another network error', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', 'Failed to load resource: net::ERR_NETWORK_CHANGED', 'http://localhost:5180/settings/format.ts'))
    p.emit('console', message('error', 'Failed to load resource: net::ERR_NETWORK_CHANGED', 'http://localhost:5180/api/v1/me'))
    p.emit('console', message('error', 'Failed to load resource: net::ERR_SOCKET_NOT_CONNECTED', 'http://localhost:5180/api/v1/me/flags'))
    expect(guard.problems()).toEqual([])
    // the page that broke from it still fails, and so do the other network errors (a test going offline allows those)
    p.emit('pageerror', new TypeError('Failed to fetch dynamically imported module: http://localhost:5180/src/settings/SettingsPage.tsx'))
    p.emit('console', message('error', 'Failed to load resource: net::ERR_INTERNET_DISCONNECTED', 'http://localhost:5180/api/v1/me'))
    p.emit('console', message('error', 'Failed to load resource: net::ERR_CONNECTION_REFUSED', 'http://localhost:5180/api/v1/me'))
    expect(guard.problems()).toHaveLength(3)
  })

  it('allows a sixth stream of notifications of one test person, not another refusal of it nor another 429', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const status = (code: number, words: string) => `Failed to load resource: the server responded with a status of ${code} (${words})`
    p.emit('console', message('error', status(429, 'Too Many Requests'), 'http://localhost:5180/api/v1/me/notifications/stream'))
    // with the name of the tab, as the page asks
    p.emit('console', message('error', status(429, 'Too Many Requests'), 'http://localhost:5180/api/v1/me/notifications/stream?page=0f6c2a51-7d0e-4c53-9d53-0f4f2b0d9a11'))
    expect(guard.problems()).toEqual([])
    p.emit('console', message('error', status(503, 'Service Unavailable'), 'http://localhost:5180/api/v1/me/notifications/stream'))
    p.emit('console', message('error', status(429, 'Too Many Requests'), 'http://localhost:5180/api/v1/me/notifications'))
    p.emit('console', message('error', status(429, 'Too Many Requests'), 'https://example.test/api/v1/me/notifications/stream'))
    p.emit('console', message('error', status(429, 'Too Many Requests')))
    expect(guard.problems()).toHaveLength(4)
  })

  it('allows WebKit\'s note about an app request whose connection closed before its answer, only on the app\'s /api/v1/', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', 'Failed to load resource: Connection terminated unexpectedly', 'http://localhost:5180/api/v1/me/notifications/unread-count?orgId=o1'))
    expect(guard.problems()).toEqual([])
    // the same words for a module of the app or another origin, and other connection errors, still fail
    p.emit('console', message('error', 'Failed to load resource: Connection terminated unexpectedly', 'http://localhost:5180/src/main.tsx'))
    p.emit('console', message('error', 'Failed to load resource: Connection terminated unexpectedly', 'https://example.test/api/v1/me'))
    p.emit('console', message('error', 'Failed to load resource: Could not connect to the server.', 'http://localhost:5180/api/v1/me'))
    expect(guard.problems()).toHaveLength(3)
  })

  it('OFFLINE_ERRORS covers Chromium\'s and WebKit\'s notes for a request made offline, not other failures', () => {
    const offline = ['Failed to load resource: net::ERR_INTERNET_DISCONNECTED', 'Failed to load resource: net::ERR_NETWORK_CHANGED', 'Failed to load resource: WebKit encountered an internal error']
    expect(offline.every(text => OFFLINE_ERRORS.test(text))).toBe(true)
    expect(OFFLINE_ERRORS.test('Failed to load resource: the server responded with a status of 500 (Internal Server Error)')).toBe(false)
    expect(OFFLINE_ERRORS.test('http://localhost:5180/api/v1/orgs/x/documents/y/collab-ticket')).toBe(false)
  })

  it('allows WebKit\'s note about the viewport key interactive-widget in every test', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', 'Viewport argument key "interactive-widget" not recognized and ignored.'))
    expect(guard.problems()).toEqual([])
    expect(DEFAULT_CONSOLE_ALLOW.every(a => a.reason.length > 0)).toBe(true)
    // Only that exact note: another viewport error still fails
    p.emit('console', message('error', 'Viewport argument key "width" not recognized and ignored.'))
    expect(guard.problems()).toHaveLength(1)
  })

  it('allows the trace\'s own second request for a picture from a chosen file, not one of the app', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const blob = 'blob:http://localhost:5180/118e277e-4cf7-4bae-8ade-e6b1566defaf'
    const refused = (address: string, directive = 'connect-src') => `Connecting to '${address}' violates the following Content Security Policy directive: "${directive} 'self' ws:". The request has been blocked.\n`
    // Chromium's words for the recorder's request, which has no address: from a real run with a trace
    p.emit('console', message('error', refused(blob), ''))
    expect(guard.problems()).toEqual([])
    // the app's own request for the same address, with both of its messages
    p.emit('console', message('error', refused(blob), 'http://localhost:5180/orgs/acme-dev'))
    p.emit('console', message('error', `Fetch API cannot load ${blob}. Refused to connect because it violates the document's Content Security Policy.`, 'http://localhost:5180/orgs/acme-dev'))
    // and another address without a place
    p.emit('console', message('error', refused('https://elsewhere.test/picture.png'), ''))
    expect(guard.problems()).toHaveLength(3)
  })

  it('allows the browser\'s ResizeObserver loop report, and only that one', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('pageerror', new Error('ResizeObserver loop completed with undelivered notifications.'))
    p.emit('pageerror', new Error('ResizeObserver loop limit exceeded'))
    expect(guard.problems()).toEqual([])
    p.emit('pageerror', new Error('ResizeObserver loop completed with undelivered notifications. And then the app threw'))
    expect(guard.problems()).toHaveLength(1)
  })
})

describe('RequestGuard', () => {
  const allowed = ['http://localhost:5180', 'http://127.0.0.1:5181', 'http://127.0.0.1:9400/']

  it('fails on a request to another site, naming the origin and the address', () => {
    const c = page()
    const guard = new RequestGuard(allowed).attach(c)
    c.emit('request', request('http://localhost:5180/api/v1/me'))
    c.emit('request', request('https://example.com/ping?x=1', 'POST'))
    c.emit('request', request('https://example.com/other'))
    c.emit('request', request('https://fonts.example.net/a.woff2'))
    expect(guard.refused()).toEqual(['https://example.com/ping?x=1', 'https://example.com/other', 'https://fonts.example.net/a.woff2'])
    expect(() => guard.check()).toThrow('requestGuard: the page requested https://example.com, https://fonts.example.net, which are not the web app')
    expect(guard.requests).toContain('POST https://example.com/ping?x=1')
  })

  it('passes the allowed origins, the web app\'s WebSocket, data:, blob: and about: addresses', () => {
    const c = page()
    const guard = new RequestGuard(allowed).attach(c)
    for (const url of ['http://localhost:5180/', 'ws://localhost:5180/?token=abc', 'http://127.0.0.1:5181/frame.html#id=1', 'http://127.0.0.1:9400/authorize?x', 'data:image/png;base64,AA', 'blob:http://localhost:5180/1-2', 'about:blank']) c.emit('request', request(url))
    expect(guard.refused()).toEqual([])
    expect(() => guard.check()).not.toThrow()
  })

  it('an origin the test allows later still passes, and only that origin', () => {
    const c = page()
    const guard = new RequestGuard(allowed).attach(c)
    c.emit('request', request('http://127.0.0.1:4110/apps/nexgile-dev/installations/new'))
    c.emit('request', request('http://127.0.0.1:4111/x'))
    guard.allow('http://127.0.0.1:4110/anything')
    expect(guard.refused()).toEqual(['http://127.0.0.1:4111/x'])
    // 127.0.0.1 and localhost are different origins
    expect(guard.isAllowed('http://127.0.0.1:5180/')).toBe(false)
  })

  it('names at most 20 addresses and counts the rest', () => {
    const c = page()
    const guard = new RequestGuard(allowed).attach(c)
    for (let i = 0; i < 25; i++) c.emit('request', request(`https://example.com/${i}`))
    expect(() => guard.check()).toThrow('… and 5 more')
  })

  it('fails on a name that is sent with the signs that hold it in its place, and not on the name alone', () => {
    const c = page()
    const guard = new RequestGuard(allowed).attach(c)
    const sends = (body: unknown) => c.emit('request', { ...request('http://localhost:5180/api/v1/projects', 'POST'), postData: () => JSON.stringify(body) })
    sends({ title: 'شركة النور (copy)' })
    // signs that somebody typed themselves, around something else
    sends({ title: '\u2068Nova\u2069 (copy)' })
    expect(() => guard.check()).not.toThrow()
    // the bytes of a file, read as text
    c.emit('request', { ...request('http://localhost:5180/api/v1/objects/1/parts/3', 'PUT'), postData: () => '\ufffd\u0007\u2068\ufffdش\u0000' })
    expect(() => guard.check()).not.toThrow()
    // cut off behind 200 letters: the second sign is gone
    sends({ title: '\u200e\u2068شركة ' })
    expect(() => guard.check()).toThrow('POST http://localhost:5180/api/v1/projects')
  })
})

describe('defaultAllowedOrigins', () => {
  const stack = stackFromEnv({})

  it('allows the web app, frames, sign-in and the stack origins journeys open on purpose, as origins', () => {
    const origins = defaultAllowedOrigins(stack, {})
    expect(origins).toEqual(['http://localhost:5180', 'http://127.0.0.1:5181', 'http://127.0.0.1:9400', 'http://127.0.0.1:4110', 'http://127.0.0.1:9500', 'http://127.0.0.1:4130'])
    // The fake model is the runner's, never the page's
    expect(origins).not.toContain('http://127.0.0.1:4120')
    for (const origin of NIGHTLY_GITHUB_ORIGINS) expect(origins).not.toContain(origin)
  })

  it('adds GitHub\'s pages in a nightly run only, and NEXGILE_E2E_ALLOWED_ORIGINS once each', () => {
    const nightly = defaultAllowedOrigins(stack, { NEXGILE_E2E_NIGHTLY: '1', NEXGILE_E2E_ALLOWED_ORIGINS: ' https://cdn.example.test/x , ,http://localhost:5180' })
    expect(nightly).toContain('https://github.com')
    expect(nightly).toContain('https://github.githubassets.com')
    expect(nightly).toContain('https://cdn.example.test')
    expect(nightly.filter(o => o === 'http://localhost:5180')).toHaveLength(1)
    expect(defaultAllowedOrigins(stack, { NEXGILE_E2E_NIGHTLY: 'true' })).not.toContain('https://github.com')
  })

  it('a RequestGuard with them passes a signed object-store download and refuses github.com outside nightly runs', () => {
    const c = page()
    const guard = new RequestGuard(defaultAllowedOrigins(stack, {})).attach(c)
    c.emit('request', request('http://127.0.0.1:9500/nexgile-dev/uploads/a.png?X-Amz-Signature=abc'))
    c.emit('request', request('https://github.com/login'))
    expect(guard.refused()).toEqual(['https://github.com/login'])
  })
})

describe('CspGuard (WEB-10)', () => {
  function fakeContext() {
    let report: ((source: unknown, violation: CspViolation) => void) | null = null
    const scripts: string[] = []
    return {
      scripts,
      report: (violation: CspViolation) => report!(null, violation),
      source: {
        exposeBinding: async (name: string, callback: (source: unknown, violation: CspViolation) => void) => {
          expect(name).toBe(CSP_VIOLATION_BINDING)
          report = callback
        },
        addInitScript: async (script: string) => {
          scripts.push(script)
        },
      },
    }
  }
  const at = (page: string, directive: string, blocked: string): CspViolation => ({ directive, blocked, page })

  it('installs the listener in every document and records what it reports', async () => {
    const context = fakeContext()
    const guard = await new CspGuard('http://localhost:5180').attach(context.source)
    expect(context.scripts).toEqual([CSP_LISTENER_SCRIPT])
    expect(CSP_LISTENER_SCRIPT).toContain("addEventListener('securitypolicyviolation'")
    context.report(at('http://localhost:5180/sign-in', 'connect-src', 'https://example.com'))
    expect(guard.seen).toHaveLength(1)
    expect(() => guard.check()).toThrow(/cspGuard: the web app broke its own Content-Security-Policy once[\s\S]*connect-src blocked https:\/\/example\.com/)
  })

  it("counts only the app's own documents: an artifact frame's policy is the frame's", async () => {
    const context = fakeContext()
    const guard = await new CspGuard('http://localhost:5180').attach(context.source)
    context.report(at('http://127.0.0.1:5181/frame.html', 'connect-src', 'https://example.com'))
    context.report(at('about:blank', 'img-src', 'https://x'))
    expect(guard.problems()).toEqual([])
    expect(() => guard.check()).not.toThrow()
  })

  it("leaves out the second request of Playwright's trace for a picture of the page, and nothing of the app's own", async () => {
    const context = fakeContext()
    const guard = await new CspGuard('http://localhost:5180').attach(context.source)
    const page = 'http://localhost:5180/o/acme/studio/skills/1?file=assets%2Fhead.png'
    context.report(at(page, 'connect-src', 'blob'))
    expect(guard.problems()).toEqual([])
    const own = [{ ...at(page, 'connect-src', 'blob'), source: 'http://localhost:5180/assets/index.js' }, at(page, 'img-src', 'blob'), at(page, 'connect-src', 'data')]
    for (const violation of own) context.report(violation)
    expect(guard.problems()).toEqual(own)
  })

  it('lets through what a test allows, matched on directive and address', async () => {
    const context = fakeContext()
    const guard = await new CspGuard('http://localhost:5180').attach(context.source)
    context.report(at('http://localhost:5180/sign-in', 'script-src', 'eval'))
    context.report(at('http://localhost:5180/sign-in', 'connect-src', 'https://example.com/x'))
    guard.allow(/^script-src\S* eval$/)
    expect(guard.problems().map(v => v.directive)).toEqual(['connect-src'])
    guard.allow('connect-src https://example.com')
    expect(() => guard.check()).not.toThrow()
  })
})
