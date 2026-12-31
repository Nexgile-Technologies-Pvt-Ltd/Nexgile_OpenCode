/**
 * The web host's crash reporter (WEB-01, host/crash.ts): what an event may hold when it leaves the
 * page, and that nothing loads or leaves without a DSN.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { crashBeforeSend } from '@/host/crash-filter'
import { SHELL_ROUTES } from '../../shell/routes'
import { CRASH_CONSENT_KEY, createWebCrashReporter, crashRouteOf, MAX_QUEUED_BREADCRUMBS, readCrashConsent, writeCrashConsent, type CrashConsent, type SentryInitOptions, type SentryLike } from '../crash'
import { scrubWebEvent } from '../crash-scrub'

const ORIGIN = 'https://app.example.test'
const PATH = '/o/acme-dev/agents/w/0f3c9a51'
const CSRF = 'csrf-6b1f0e2d9a7c4e'
const AUTH = 'Bearer eyJhbGciOiJIUzI1NiJ9.c2VjcmV0'
const INVITE = 'inv-92c4a7d1e0f3'

/** What Sentry would build for an error on {@link PATH}: the page address, headers, breadcrumbs. */
function sentryEvent(error: Error, hint?: { tags?: Record<string, string>; extra?: Record<string, unknown> }) {
  return {
    event_id: 'e1',
    message: undefined,
    exception: { values: [{ type: error.name, value: error.message, stacktrace: { frames: [{ filename: `${ORIGIN}/assets/app-1a2b3c.js`, lineno: 10 }] } }] },
    user: { id: 'user-1', email: 'someone@example.test', ip_address: '203.0.113.9' },
    request: {
      url: `${ORIGIN}${PATH}?route=allSessions&invite=${INVITE}#token=${INVITE}`,
      headers: { 'X-CSRF-Token': CSRF, Authorization: AUTH, 'User-Agent': 'Mozilla/5.0', Referer: `${ORIGIN}/o/acme-dev/agents` },
      cookies: { session: 'cookie-value-123' },
    },
    breadcrumbs: [
      { category: 'navigation', data: { from: '/o/acme-dev/agents', to: `${PATH}?route=allSessions` } },
      {
        category: 'fetch',
        data: {
          url: `${ORIGIN}/api/v1/orgs/acme-dev/workspaces/0f3c9a51?invite=${INVITE}`,
          method: 'GET',
          headers: { 'x-csrf-token': CSRF, authorization: AUTH, accept: 'application/json' },
          access_token: 'tok-secret-value',
        },
      },
      { category: 'console', message: `Opened ${PATH} for acme-dev (workspace 0f3c9a51)` },
      { category: 'xhr', data: { url: `https://third-party.example.org/collect?id=${INVITE}#token=${INVITE}` } },
    ],
    tags: { ...(hint?.tags ?? {}) },
    extra: { ...(hint?.extra ?? {}), apiKey: 'sk-should-not-leave' },
    contexts: { page: { href: `${ORIGIN}${PATH}`, title: 'acme-dev' } },
  }
}

function fakeSentry() {
  const sent: unknown[] = []
  const crumbs: unknown[] = []
  let options: SentryInitOptions | null = null
  let inits = 0
  const sentry: SentryLike = {
    init(next) {
      inits += 1
      options = next
    },
    addBreadcrumb(crumb) {
      if (!options) throw new Error('addBreadcrumb before init')
      crumbs.push(crumb)
    },
    captureException(error, hint) {
      if (!options) throw new Error('captureException before init')
      const event = options.beforeSend(sentryEvent(error as Error, hint))
      if (event !== null && event !== undefined) sent.push(event)
    },
  }
  let loads = 0
  return {
    sent,
    crumbs,
    get inits() { return inits },
    get loads() { return loads },
    get options() { return options },
    load: () => {
      loads += 1
      return Promise.resolve(sentry)
    },
  }
}

const at = (pathname: string) => () => ({ origin: ORIGIN, pathname })

describe('crashRouteOf', () => {
  test('names the route pattern and its area', () => {
    expect(crashRouteOf(PATH)).toEqual({
      pattern: '/o/:orgSlug/agents/w/:workspaceId',
      area: 'workspace',
      params: { orgSlug: 'acme-dev', workspaceId: '0f3c9a51' },
    })
    expect(crashRouteOf('/o/acme-dev/agents/w/0f3c9a51/creation').area).toBe('frames')
    expect(crashRouteOf('/sign-in').area).toBe('auth')
    expect(crashRouteOf('/o/acme-dev/settings/members').area).toBe('settings')
    expect(crashRouteOf('/').pattern).toBe('/')
  })

  test('a path no route matches is /:unknown in the shell area, with no values', () => {
    expect(crashRouteOf('/no/such/page/acme-dev')).toEqual({ pattern: '/:unknown', area: 'shell', params: {} })
  })
})

describe('scrubWebEvent', () => {
  const scrub = (pathname: string, event: unknown) => scrubWebEvent(event, { origin: ORIGIN, pathname, release: '1.2.3' })

  test('an error on a workspace page leaves with its route, area and release, and none of the values', () => {
    const out = scrub(PATH, sentryEvent(new Error(`Workspace 0f3c9a51 of acme-dev failed`))) as Record<string, any>
    expect(out.tags).toEqual({ route: '/o/:orgSlug/agents/w/:workspaceId', area: 'workspace', release: '1.2.3' })
    const text = JSON.stringify(out)
    for (const leaked of ['acme-dev', '0f3c9a51', CSRF, AUTH, 'eyJhbGciOiJIUzI1NiJ9', '#token=', INVITE, 'someone@example.test', '203.0.113.9', 'cookie-value-123', 'tok-secret-value', 'sk-should-not-leave']) { // gitleaks:allow: a test value, not a secret (OPS-05)
      expect(text).not.toContain(leaked)
    }
    expect(out.user).toBeUndefined()
    expect(out.request.cookies).toBeUndefined()
    expect(out.request.url).toBe(`${ORIGIN}/o/:orgSlug/agents/w/:workspaceId?route=[REDACTED]&invite=[REDACTED]`)
    expect(out.request.headers).toEqual({ 'User-Agent': 'Mozilla/5.0', Referer: `${ORIGIN}/o/:orgSlug/agents` })
    expect(out.exception.values[0].value).toBe('Workspace :workspaceId of :orgSlug failed')
  })

  test('stack frames keep the built file path, so traces still point at code', () => {
    const out = scrub(PATH, sentryEvent(new Error('x'))) as Record<string, any>
    expect(out.exception.values[0].stacktrace.frames[0].filename).toBe(`${ORIGIN}/assets/app-1a2b3c.js`)
  })

  test('breadcrumbs: navigation paths become patterns, platform calls name only the service, credential headers are gone', () => {
    const out = scrub(PATH, sentryEvent(new Error('x'))) as Record<string, any>
    const [navigation, fetchCrumb, consoleCrumb, thirdParty] = out.breadcrumbs
    expect(navigation.data).toEqual({ from: '/o/:orgSlug/agents', to: '/o/:orgSlug/agents/w/:workspaceId?route=[REDACTED]' })
    expect(fetchCrumb.data.url).toBe(`${ORIGIN}/api/:rest?invite=[REDACTED]`)
    expect(fetchCrumb.data.headers).toEqual({ accept: 'application/json' })
    expect(fetchCrumb.data.access_token).toBe('[REDACTED]')
    expect(consoleCrumb.message).toBe('Opened /o/:orgSlug/agents/w/:workspaceId for :orgSlug (workspace :workspaceId)')
    // Another site's address keeps its path (it is not this app's), but loses query values and fragment
    expect(thirdParty.data.url).toBe('https://third-party.example.org/collect?id=[REDACTED]')
  })

  test('the caller names the area; a name that is not an area falls back to the route', () => {
    const named = scrub(PATH, sentryEvent(new Error('x'), { tags: { area: 'frames' } })) as Record<string, any>
    expect(named.tags.area).toBe('frames')
    const bogus = scrub(PATH, sentryEvent(new Error('x'), { tags: { area: 'acme-dev' } })) as Record<string, any>
    expect(bogus.tags.area).toBe('workspace')
    expect(JSON.stringify(bogus)).not.toContain('acme-dev')
  })

  test('an unknown page is /:unknown; platform paths are /api/:rest and /mcp/:rest', () => {
    const out = scrub('/totally/unknown', {
      request: { url: `${ORIGIN}/totally/unknown?x=1` },
      breadcrumbs: [
        { data: { url: `${ORIGIN}/mcp/v1/orgs/acme-dev/servers` } },
        { data: { url: `${ORIGIN}/somewhere/else` } },
      ],
    }) as Record<string, any>
    expect(out.tags.route).toBe('/:unknown')
    expect(out.tags.area).toBe('shell')
    expect(out.request.url).toBe(`${ORIGIN}/:unknown?x=[REDACTED]`)
    expect(out.breadcrumbs[0].data.url).toBe(`${ORIGIN}/mcp/:rest`)
    expect(out.breadcrumbs[1].data.url).toBe(`${ORIGIN}/:unknown`)
  })

  test('token-bearing pages (invite, feedback form) leave without the token', () => {
    const out = scrub('/f/org-77aa/tok-5e5e5e5e', {
      message: 'Form tok-5e5e5e5e of org-77aa did not load',
      request: { url: `${ORIGIN}/f/org-77aa/tok-5e5e5e5e` },
    }) as Record<string, any>
    expect(out.tags.route).toBe('/f/:orgId/:token')
    expect(JSON.stringify(out)).not.toContain('tok-5e5e5e5e')
    expect(JSON.stringify(out)).not.toContain('org-77aa')
    expect(out.message).toBe('Form :token of :orgId did not load')
  })

  test("the unsubscribe page (WEB-15) leaves without the email link's #t= token, in its address and in any text", () => {
    const token = 'v1.eyJ1IjoiYWJjIn0.c2lnbmF0dXJl' // gitleaks:allow: a test value, not a secret (OPS-05)
    const out = scrub('/unsubscribe', {
      message: `Unsubscribe failed for /unsubscribe#t=${token}`,
      request: { url: `${ORIGIN}/unsubscribe#t=${token}` },
      breadcrumbs: [{ category: 'navigation', data: { from: `/unsubscribe#t=${token}`, to: '/unsubscribe' } }, { category: 'console', message: `opened ${ORIGIN}/unsubscribe#x=1&t=${token}` }],
    }) as Record<string, any>
    expect(out.tags.route).toBe('/unsubscribe')
    expect(JSON.stringify(out)).not.toContain(token)
    expect(JSON.stringify(out)).not.toContain('#t=')
  })

  test('values shorter than three characters are left alone, so words are not mangled', () => {
    const out = scrub('/account/me', { message: 'meaning of name' }) as Record<string, any>
    expect(out.message).toBe('meaning of name')
    expect(out.tags.route).toBe('/account/:tab')
  })

  test('cycles and deep values do not throw; the input is not changed', () => {
    const input: Record<string, any> = { extra: { nested: {} }, request: { headers: { Authorization: AUTH } } }
    let node = input.extra.nested
    for (let i = 0; i < 20; i++) node = node.child = { at: PATH }
    const before = JSON.stringify(input)
    const out = scrub(PATH, input) as Record<string, any>
    expect(JSON.stringify(out)).toContain('[MaxDepth]')
    expect(JSON.stringify(input)).toBe(before)
    expect(out.request.headers).toEqual({})
    expect(scrub(PATH, null)).toBeNull()
    expect(scrub(PATH, 'text')).toBe('text')
  })
})

const granted = () => 'granted' as const

describe('createWebCrashReporter', () => {
  const realFetch = globalThis.fetch
  let requests = 0

  beforeEach(() => {
    requests = 0
    globalThis.fetch = (() => {
      requests += 1
      return Promise.reject(new Error('no request may leave in this test'))
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  test('with a DSN: an error thrown on a workspace page is sent with route, area and release, and no slug, id, header value or fragment', async () => {
    const sentry = fakeSentry()
    const reporter = createWebCrashReporter({ consent: granted, dsn: 'https://key@o0.ingest.example.test/1', release: '2026.11.29', environment: 'test', loadSentry: sentry.load, location: at(PATH) })
    expect(reporter.enabled).toBe(true)
    reporter.init({ beforeSend: crashBeforeSend })
    await reporter.ready
    expect(sentry.options).toMatchObject({ dsn: 'https://key@o0.ingest.example.test/1', release: '2026.11.29', environment: 'test', sendDefaultPii: false })

    reporter.captureException(new Error('Workspace 0f3c9a51 failed to load'), { tags: { area: 'workspace' } })
    expect(sentry.sent).toHaveLength(1)
    const event = sentry.sent[0] as Record<string, any>
    expect(event.tags).toEqual({ area: 'workspace', route: '/o/:orgSlug/agents/w/:workspaceId', release: '2026.11.29' })
    const text = JSON.stringify(event)
    for (const leaked of ['acme-dev', '0f3c9a51', CSRF, AUTH, '#token=', INVITE]) expect(text).not.toContain(leaked)
    expect(requests).toBe(0)
  })

  test('the app filter runs first: an event it drops is not sent', async () => {
    const sentry = fakeSentry()
    const reporter = createWebCrashReporter({ consent: granted, dsn: 'https://k@example.test/1', loadSentry: sentry.load, location: at(PATH) })
    reporter.init({ beforeSend: crashBeforeSend })
    await reporter.ready
    reporter.captureException(new Error('Received `true` for a non-boolean attribute'))
    expect(sentry.sent).toHaveLength(0)
    reporter.captureException(new Error('a real one'))
    expect(sentry.sent).toHaveLength(1)
  })

  test("started without a filter, as the shell does, the app's own one holds", async () => {
    const sentry = fakeSentry()
    const reporter = createWebCrashReporter({ consent: granted, dsn: 'https://k@example.test/1', loadSentry: sentry.load, location: at(PATH) })
    reporter.init()
    await reporter.ready
    reporter.captureException(new Error('Received `true` for a non-boolean attribute'))
    expect(sentry.sent).toHaveLength(0)
    reporter.captureException(new Error('a real one'))
    expect(sentry.sent).toHaveLength(1)
    // `mountApp` hands its filter over later: from then on that one is asked
    reporter.init({ beforeSend: () => null })
    reporter.captureException(new Error('another real one'))
    expect(sentry.sent).toHaveLength(1)
  })

  test('init twice (shell, then mountApp) starts Sentry once and uses the newest filter', async () => {
    const sentry = fakeSentry()
    const reporter = createWebCrashReporter({ consent: granted, dsn: 'https://k@example.test/1', loadSentry: sentry.load, location: at(PATH) })
    reporter.init({ beforeSend: () => null })
    reporter.init({ beforeSend: crashBeforeSend })
    await reporter.ready
    expect(sentry.loads).toBe(1)
    expect(sentry.inits).toBe(1)
    reporter.captureException(new Error('after the second init'))
    expect(sentry.sent).toHaveLength(1)
  })

  test('errors before Sentry has loaded are queued (up to 20) and sent once it has', async () => {
    const sentry = fakeSentry()
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const reporter = createWebCrashReporter({
      consent: granted,
      dsn: 'https://k@example.test/1',
      loadSentry: () => gate.then(sentry.load),
      location: at(PATH),
    })
    reporter.init({ beforeSend: crashBeforeSend })
    for (let i = 0; i < 25; i++) reporter.captureException(new Error(`early ${i}`))
    expect(sentry.sent).toHaveLength(0)
    release()
    await reporter.ready
    expect(sentry.sent).toHaveLength(20)
    expect((sentry.sent[0] as Record<string, any>).exception.values[0].value).toBe('early 0')
  })

  test('breadcrumbs (WEB-09): kept until Sentry starts (the newest 30), then added; none without a DSN or after a no', async () => {
    const sentry = fakeSentry()
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const reporter = createWebCrashReporter({ consent: granted, dsn: 'https://k@example.test/1', loadSentry: () => gate.then(sentry.load), location: at(PATH) })
    reporter.init({ beforeSend: crashBeforeSend })
    for (let i = 0; i < 35; i++) reporter.addBreadcrumb({ category: 'files', message: 'file_too_large', data: { area: 'files', kind: 'preview', sizeMb: i } })
    expect(sentry.crumbs).toHaveLength(0)
    release()
    await reporter.ready
    expect(sentry.crumbs).toHaveLength(MAX_QUEUED_BREADCRUMBS)
    expect(sentry.crumbs[0]).toEqual({ category: 'files', message: 'file_too_large', data: { area: 'files', kind: 'preview', sizeMb: 5 } })
    reporter.addBreadcrumb({ category: 'files', message: 'file_read_failed', data: { area: 'files', code: 'HANDLER_ERROR' } })
    expect(sentry.crumbs).toHaveLength(31)

    const none = fakeSentry()
    const withoutDsn = createWebCrashReporter({ consent: granted, dsn: undefined, loadSentry: none.load, location: at(PATH) })
    withoutDsn.init({ beforeSend: crashBeforeSend })
    withoutDsn.addBreadcrumb({ category: 'files', message: 'file_too_large' })
    const refused = fakeSentry()
    const denied = createWebCrashReporter({ consent: () => 'denied', dsn: 'https://k@example.test/1', loadSentry: refused.load, location: at(PATH) })
    denied.init({ beforeSend: crashBeforeSend })
    denied.addBreadcrumb({ category: 'files', message: 'file_too_large' })
    await Promise.resolve()
    expect(none.loads + refused.loads).toBe(0)
    expect(none.crumbs.length + refused.crumbs.length).toBe(0)
    expect(requests).toBe(0)
  })

  test('without a DSN: @sentry/react is never loaded or started and no request leaves the page', async () => {
    const sentry = fakeSentry()
    const reporter = createWebCrashReporter({ consent: granted, dsn: undefined, loadSentry: sentry.load, location: at(PATH) })
    expect(reporter.enabled).toBe(false)
    reporter.init({ beforeSend: crashBeforeSend })
    reporter.captureException(new Error('nobody hears this'))
    await reporter.ready
    expect(sentry.loads).toBe(0)
    expect(sentry.inits).toBe(0)
    expect(requests).toBe(0)
  })

  test('a blank DSN counts as none', async () => {
    const sentry = fakeSentry()
    const reporter = createWebCrashReporter({ consent: granted, dsn: '   ', loadSentry: sentry.load, location: at(PATH) })
    reporter.init({ beforeSend: crashBeforeSend })
    await reporter.ready
    expect(reporter.enabled).toBe(false)
    expect(sentry.loads).toBe(0)
  })

  test('captureException before init sends nothing and does not load Sentry', () => {
    const sentry = fakeSentry()
    const reporter = createWebCrashReporter({ consent: granted, dsn: 'https://k@example.test/1', loadSentry: sentry.load, location: at(PATH) })
    reporter.captureException(new Error('too early'))
    expect(sentry.loads).toBe(0)
  })

  test('a reporter that fails to load logs once and the page goes on', async () => {
    const warnings: unknown[][] = []
    const realWarn = console.warn
    console.warn = (...args: unknown[]) => { warnings.push(args) }
    try {
      const reporter = createWebCrashReporter({ consent: granted, dsn: 'https://k@example.test/1', loadSentry: () => Promise.reject(new Error('chunk failed')), location: at(PATH) })
      reporter.init({ beforeSend: crashBeforeSend })
      await reporter.ready
      reporter.captureException(new Error('after a failed load'))
      expect(warnings).toHaveLength(1)
      expect(String(warnings[0]![0])).toContain('Crash reports are off')
    } finally {
      console.warn = realWarn
    }
  })

  test('release is dev when unset', async () => {
    const sentry = fakeSentry()
    const reporter = createWebCrashReporter({ consent: granted, dsn: 'https://k@example.test/1', release: '', loadSentry: sentry.load, location: at('/sign-in') })
    reporter.init({ beforeSend: crashBeforeSend })
    await reporter.ready
    reporter.captureException(new Error('x'))
    expect((sentry.sent[0] as Record<string, any>).tags).toMatchObject({ release: 'dev', route: '/sign-in', area: 'auth' })
  })

  test('no consent yet: Sentry is not loaded and nothing is sent; a yes starts it (consentChanged)', async () => {
    const sentry = fakeSentry()
    let consent: CrashConsent = 'unset'
    const reporter = createWebCrashReporter({ consent: () => consent, dsn: 'https://k@example.test/1', loadSentry: sentry.load, location: at(PATH) })
    reporter.init({ beforeSend: crashBeforeSend })
    reporter.captureException(new Error('before the yes'))
    reporter.consentChanged()
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(sentry.loads).toBe(0)
    consent = 'granted'
    reporter.consentChanged()
    reporter.consentChanged()
    await reporter.ready
    expect(sentry.loads).toBe(1)
    reporter.captureException(new Error('after the yes'))
    expect(sentry.sent).toHaveLength(1)
    expect(requests).toBe(0)
  })

  test('a no after Sentry started drops every later event', async () => {
    const sentry = fakeSentry()
    let consent: CrashConsent = 'granted'
    const reporter = createWebCrashReporter({ consent: () => consent, dsn: 'https://k@example.test/1', loadSentry: sentry.load, location: at(PATH) })
    reporter.init({ beforeSend: crashBeforeSend })
    await reporter.ready
    consent = 'denied'
    reporter.consentChanged()
    reporter.captureException(new Error('after the no'))
    expect(sentry.sent).toHaveLength(0)
    // Sentry's own captures (an unhandled error) pass the same filter
    expect(sentry.options!.beforeSend({ message: 'x' })).toBeNull()
  })

  test('a denied choice never loads Sentry', async () => {
    const sentry = fakeSentry()
    const reporter = createWebCrashReporter({ consent: () => 'denied', dsn: 'https://k@example.test/1', loadSentry: sentry.load, location: at(PATH) })
    reporter.init({ beforeSend: crashBeforeSend })
    reporter.consentChanged()
    reporter.captureException(new Error('x'))
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(sentry.loads).toBe(0)
  })

  test('the routes table is the shell table', () => {
    expect(crashRouteOf('/inbox', SHELL_ROUTES).area).toBe('account')
  })
})

describe('the crash reporting choice in this browser', () => {
  function memoryStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial))
    return {
      data,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value) },
      removeItem: (key: string) => { data.delete(key) },
    }
  }

  test('is unset until a choice is stored, then the stored yes or no', () => {
    const storage = memoryStorage()
    expect(readCrashConsent(storage)).toBe('unset')
    expect(writeCrashConsent('granted', storage)).toBe(true)
    expect(storage.data.get(CRASH_CONSENT_KEY)).toBe('"granted"')
    expect(readCrashConsent(storage)).toBe('granted')
    writeCrashConsent('denied', storage)
    expect(readCrashConsent(storage)).toBe('denied')
  })

  test('anything else stored, no storage, or a storage that throws reads as unset', () => {
    expect(readCrashConsent(memoryStorage({ [CRASH_CONSENT_KEY]: '"maybe"' }))).toBe('unset')
    expect(readCrashConsent(memoryStorage({ [CRASH_CONSENT_KEY]: '{not json' }))).toBe('unset')
    expect(readCrashConsent(null)).toBe('unset')
    const throwing = { getItem: () => { throw new Error('SecurityError') }, setItem: () => { throw new Error('QuotaExceededError') }, removeItem: () => {} }
    expect(readCrashConsent(throwing)).toBe('unset')
    expect(writeCrashConsent('granted', throwing)).toBe(false)
    expect(writeCrashConsent('granted', null)).toBe(false)
  })
})
