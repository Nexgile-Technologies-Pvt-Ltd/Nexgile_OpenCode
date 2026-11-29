/**
 * The root of the app (FND-03, AppRoot.tsx through host/root.ts): the title row is kept clear of the caption buttons only
 * where the host draws them (window controls on Windows), and a crash of the whole tree reaches the
 * host's crash reporter once: through Sentry's boundary when a Sentry client is set up (the desktop
 * host), through the host's reporter otherwise.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as Sentry from '@sentry/react'
import { reportRootCrash, titleRowInsets } from '../root'
import { TITLE_BAR_HEIGHT } from '../../../shared/window-chrome'
import { installAppHost, resetAppHostForTests } from '../index'
import { createConsoleLogger } from '../console'
import { createTestHost } from '../test'
import type { CrashReporter } from '../types'

const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })

describe('titleRowInsets', () => {
  test.each([
    [true, true, { top: TITLE_BAR_HEIGHT }],
    [true, false, null],
    [false, true, null],
    [false, false, null],
  ] as const)('window controls %p, Windows %p: %p', (windowControls, windows, expected) => {
    expect(titleRowInsets(windowControls, windows)).toEqual(expected)
  })
})

describe('reportRootCrash', () => {
  let captured: Array<{ error: unknown; context: unknown }>

  beforeEach(() => {
    resetAppHostForTests()
    captured = []
    const crash: CrashReporter = { init: () => {}, captureException: (error, context) => { captured.push({ error, context }) } }
    installAppHost(createTestHost({ logger: quiet, crash }))
  })

  afterEach(() => {
    Sentry.getCurrentScope().setClient(undefined)
    resetAppHostForTests()
  })

  test('with no Sentry client, the host crash reporter gets the error and the component stack, once', () => {
    expect(Sentry.getClient()).toBeUndefined()
    const error = new Error('render failed')
    reportRootCrash(error, '\n    at App')
    expect(captured).toEqual([{ error, context: { extra: { componentStack: '\n    at App' } } }])
  })

  test('with a Sentry client (the desktop host), Sentry\'s boundary reports it and the host reporter is not called', () => {
    Sentry.getCurrentScope().setClient({} as unknown as Sentry.BrowserClient)
    expect(Sentry.getClient()).toBeDefined()
    reportRootCrash(new Error('render failed'), '\n    at App')
    expect(captured).toEqual([])
  })
})
