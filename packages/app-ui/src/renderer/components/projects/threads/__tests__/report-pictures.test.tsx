/**
 * WEB-09 step 3: a thread report's screenshots are drawn through `useFileThumbnail`: the desktop's
 * `thumbnail://` as before, and in the browser no `thumbnail://` address at all (the runner's
 * picture arrives later; until then a placeholder of the same size holds the name).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { PlatformProvider, type PlatformActions } from '@nexgile/ui'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadReport } from '@nexgile/shared/threads/types'
import { installAppHost, resetAppHostForTests } from '../../../../host'
import { createConsoleLogger } from '../../../../host/console'
import { createTestHost } from '../../../../host/test'
import { ReportPictures } from '../ThreadApp'
import { useThreadDesktopActions, type ThreadDesktopActions } from '../desktop-only'
import type { HostMethodName } from '../../../../host/types'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()
const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window
const SHOTS = ['/work/.nexgile/shots/home-desktop.png', '/work/.nexgile/shots/home-phone.png']
const report = { screenshots: SHOTS, recordings: [] } as unknown as ThreadReport

function render(localFolders: boolean): string {
  const host = createTestHost({ logger: quiet, capabilities: { localFolders } })
  g.window = { electronAPI: host.api }
  installAppHost(host)
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ReportPictures report={report} threadId="t1" workspaceId="w1" projectSlug="p" /></I18nextProvider>)
}

beforeEach(() => resetAppHostForTests())
afterEach(() => {
  resetAppHostForTests()
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('ReportPictures thumbnails', () => {
  test('the desktop: each screenshot through thumbnail://, as before', () => {
    const html = render(true)
    for (const path of SHOTS) expect(html).toContain(`src="thumbnail://thumb/${encodeURIComponent(path)}"`)
    expect(html).not.toContain('thread-report-screenshot-pending')
  })

  test('the browser: no thumbnail:// address; a placeholder named after each file until the runner\'s picture arrives', () => {
    const html = render(false)
    expect(html).not.toContain('thumbnail://')
    expect(html.match(/data-testid="thread-report-screenshot-pending"/g)).toHaveLength(2)
    expect(html).toContain('aria-label="home-desktop.png"')
    expect(html).toContain('aria-label="home-phone.png"')
    // Still one button per screenshot, which opens it
    expect(html.match(/data-testid="thread-report-screenshot"/g)).toHaveLength(2)
  })
})

/**
 * WEB-05 step 7: Copy wake link and Open trace need the person's own computer; the web app's host does not offer
 * `threads.getWakeLink` or `threads.openTrace`, so the controls are left out there.
 */
describe('desktop-only thread actions', () => {
  const recorded = {
    screenshots: [],
    recordings: [{ journey: 'checkout', environment: 'desktop', at: '2026-12-01T00:00:00.000Z', video: '/work/.nexgile/rec/checkout.webm', trace: '/work/.nexgile/rec/checkout.zip' }],
  } as unknown as ThreadReport

  function renderWith(isMethodAvailable?: (name: HostMethodName) => boolean): { html: string; actions: ThreadDesktopActions } {
    const host = createTestHost({ logger: quiet, ...(isMethodAvailable ? { capabilities: { isMethodAvailable } } : {}) })
    g.window = { electronAPI: host.api }
    installAppHost(host)
    let actions: ThreadDesktopActions = { wakeLink: false, openTrace: false }
    function Probe() {
      actions = useThreadDesktopActions()
      return null
    }
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <Probe />
        <ReportPictures report={recorded} threadId="t1" workspaceId="w1" projectSlug="p" />
      </I18nextProvider>,
    )
    return { html, actions }
  }

  test('the desktop offers both: Open trace shows beside Watch', () => {
    const { html, actions } = renderWith()
    expect(actions).toEqual({ wakeLink: true, openTrace: true })
    expect(html).toContain('data-testid="thread-recording-trace"')
    expect(html).toContain('data-testid="thread-recording-watch"')
  })

  test('a host without the two methods (the web app): no Open trace, no Copy wake link; Watch stays', () => {
    const asked: string[] = []
    const { html, actions } = renderWith((name) => {
      asked.push(name)
      return name !== 'threads.getWakeLink' && name !== 'threads.openTrace'
    })
    expect(actions).toEqual({ wakeLink: false, openTrace: false })
    expect(asked).toContain('threads.getWakeLink')
    expect(asked).toContain('threads.openTrace')
    expect(html).not.toContain('data-testid="thread-recording-trace"')
    expect(html).toContain('data-testid="thread-recording-watch"')
  })

  test('the button says what it does: Watch in the video app of the computer, Download in the browser', () => {
    const button = (actions: PlatformActions) => {
      resetAppHostForTests()
      const host = createTestHost({ logger: quiet })
      g.window = { electronAPI: host.api }
      installAppHost(host)
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n}>
          <PlatformProvider actions={actions}><ReportPictures report={recorded} threadId="t1" workspaceId="w1" projectSlug="p" /></PlatformProvider>
        </I18nextProvider>,
      )
      return /data-testid="thread-recording-watch"[^>]*>([^<]*)</.exec(html)?.[1]
    }
    expect(button({ onOpenFileExternal: () => {} })).toBe('Watch')
    expect(button({ onOpenFileExternal: () => {}, openFileLabel: 'Download' })).toBe('Download')
  })
})
