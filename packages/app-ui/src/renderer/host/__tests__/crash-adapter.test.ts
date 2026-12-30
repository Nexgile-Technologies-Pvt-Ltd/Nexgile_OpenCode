/**
 * The desktop crash reporter (FND-03): it gives Sentry the options the desktop entry gave it before
 * the host seam, and the `beforeSend` every report passes drops the ignored console messages and
 * takes secrets out of headers and breadcrumbs.
 */
import { describe, expect, test } from 'bun:test'
import { createRequire } from 'node:module'
import { createDesktopCrashReporter, type DesktopSentry } from '../desktop/crash'
import { crashBeforeSend, IGNORED_CONSOLE_PATTERNS, setCrashRedactionContext } from '../crash-filter'

// Built from parts so the repository holds no key-shaped string
const TEST_KEY = ['sk', 'ant', 'api03', 'TESTKEY'].join('-')

function fakeSentry() {
  const calls = {
    init: [] as Array<{ options: Record<string, unknown>; originalInit: unknown }>,
    consoleIntegration: [] as unknown[],
    captured: [] as Array<{ error: unknown; context: unknown }>,
  }
  const reactInit = () => undefined
  const integration = { name: 'CaptureConsole' }
  const sentry = {
    init: (options: Record<string, unknown>, originalInit: unknown) => { calls.init.push({ options, originalInit }) },
    reactInit,
    captureException: (error: unknown, context?: unknown) => { calls.captured.push({ error, context }) },
    captureConsoleIntegration: (options: unknown) => { calls.consoleIntegration.push(options); return integration },
  } as unknown as DesktopSentry
  return { sentry, calls, reactInit, integration }
}

describe('the desktop crash reporter', () => {
  test('starts Sentry with the dual init: console errors as events, the filter as beforeSend, React init second', () => {
    const { sentry, calls, reactInit, integration } = fakeSentry()
    const beforeSend = (event: unknown) => event
    createDesktopCrashReporter(sentry).init({ beforeSend })

    expect(calls.init).toHaveLength(1)
    const { options, originalInit } = calls.init[0]!
    // The options main.tsx passed before: only these two keys (DSN and the rest come from the main process)
    expect(Object.keys(options).sort()).toEqual(['beforeSend', 'integrations'])
    expect(options.integrations).toEqual([integration])
    expect(calls.consoleIntegration).toEqual([{ levels: ['error'] }])
    expect(originalInit).toBe(reactInit)
    expect(typeof options.beforeSend).toBe('function')
  })

  test('its beforeSend is the one mountApp passes: what that returns is what Sentry gets', () => {
    const { sentry, calls } = fakeSentry()
    const seen: unknown[] = []
    createDesktopCrashReporter(sentry).init({ beforeSend: event => { seen.push(event); return null } })
    const beforeSend = calls.init[0]!.options.beforeSend as (event: unknown, hint?: unknown) => unknown
    const event = { message: 'boom' }
    expect(beforeSend(event, {})).toBeNull()
    expect(seen).toEqual([event])
  })

  test('captureException passes the error and its tags and extra through unchanged', () => {
    const { sentry, calls } = fakeSentry()
    const reporter = createDesktopCrashReporter(sentry)
    const error = new Error('composer crashed')
    reporter.captureException(error, { tags: { errorSource: 'chat-input' }, extra: { sessionId: 's1' } })
    expect(calls.captured).toEqual([{ error, context: { tags: { errorSource: 'chat-input' }, extra: { sessionId: 's1' } } }])
  })

  test('does nothing until init is called', () => {
    const { sentry, calls } = fakeSentry()
    createDesktopCrashReporter(sentry)
    expect(calls.init).toEqual([])
    expect(calls.consoleIntegration).toEqual([])
  })

  test('Sentry for Electron and Sentry for React bring the same version of the core: with two, what the first one captures finds no client and is lost', () => {
    // React's init starts the client, Electron's captureException looks for it, and the core keeps clients by its version.
    // So an upgrade of @sentry/electron to 8 needs the @sentry/react of the same version of the core in the same step
    const ours = createRequire(import.meta.url)
    const coreOf = (entry: string): string => (createRequire(ours.resolve(entry))('@sentry/core/package.json') as { version: string }).version
    expect(coreOf('@sentry/electron/renderer')).toBe(coreOf('@sentry/react'))
  })
})

describe('crashBeforeSend', () => {
  test.each(IGNORED_CONSOLE_PATTERNS.map(pattern => [pattern]))('drops an event whose message holds %p', pattern => {
    expect(crashBeforeSend({ message: `Warning: ${pattern} (at Foo)` })).toBeNull()
  })

  test('drops an exception whose first value holds an ignored pattern', () => {
    expect(crashBeforeSend({ exception: { values: [{ value: `x ${IGNORED_CONSOLE_PATTERNS[2]} y` }] } })).toBeNull()
  })

  test('keeps any other event, the same object', () => {
    const event = { message: 'TypeError: cannot read properties of undefined', exception: { values: [{ value: 'other' }] } }
    expect(crashBeforeSend(event)).toBe(event)
    expect(crashBeforeSend({})).toEqual({})
  })

  test('takes the key out of request headers and breadcrumb data, so nothing in the report holds it', () => {
    const event = {
      message: 'request failed',
      request: { url: 'https://api.example.test/v1/messages', headers: { Authorization: `Bearer ${TEST_KEY}`, 'X-Api-Key': TEST_KEY, Accept: 'application/json' } },
      breadcrumbs: [
        { category: 'fetch', data: { apiKey: TEST_KEY, url: 'https://api.example.test', status: 401 } },
        { category: 'ui.click', message: 'clicked Send' },
        { category: 'console', data: { authToken: TEST_KEY, arguments: ['ok'] } },
      ],
    }
    const sent = crashBeforeSend(event)
    expect(sent).not.toBeNull()
    const text = JSON.stringify(sent)
    expect(text).not.toContain(TEST_KEY)
    expect(text).not.toContain('TESTKEY')
    // What is not secret stays
    expect(text).toContain('application/json')
    expect(text).toContain('clicked Send')
    expect(text).toContain('"status":401')
  })

  test('a header holding a secret is redacted whatever its case, an event with no headers or breadcrumbs is fine', () => {
    const sent = crashBeforeSend({ request: { headers: { authorization: `Bearer ${TEST_KEY}`, cookie: `session=${TEST_KEY}` } } }) as { request: { headers: Record<string, string> } }
    expect(JSON.stringify(sent)).not.toContain(TEST_KEY)
    expect(crashBeforeSend({ request: {} })).toEqual({ request: {} })
    expect(crashBeforeSend({ breadcrumbs: [] })).toEqual({ breadcrumbs: [] })
  })

  test('takes out the home folder the host gave, credentials in text and the person\'s words (DSK-08)', () => {
    const event = {
      exception: { values: [{ value: `ENOENT: open 'C:\\Users\\Asha Rao\\notes.md' with ${TEST_KEY}`, stacktrace: { frames: [{ filename: 'app:///dist/renderer/assets/index-abc.js', lineno: 88 }] } }] },
      extra: { prompt: 'Summarise the board minutes' },
    }
    try {
      setCrashRedactionContext({ home: 'C:\\Users\\Asha Rao' })
      const text = JSON.stringify(crashBeforeSend(event))
      for (const gone of ['Asha Rao', TEST_KEY, 'board minutes']) expect(text).not.toContain(gone)
      expect(event.exception.values[0]!.value).toStartWith("ENOENT: open '~\\notes.md' with sk-")
      expect(text).toContain('"lineno":88')
    } finally {
      setCrashRedactionContext({})
    }
  })
})
