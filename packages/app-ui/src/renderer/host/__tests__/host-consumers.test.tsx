/**
 * The screens that read the host (FND-03): the composer's error boundary reports through the
 * host's crash reporter with the tags it always had, session file thumbnails follow
 * `localFolders`, and Settings > App shows its update and background controls by `appUpdates`
 * and `isMethodAvailable('setBackgroundSettings')`. Settings > Browser shows the person's own Chrome and cookie import
 * only where their methods are offered (WEB-08: not in the web app). Settings > Output lists, opens and exports the
 * computer's log files only where `getLogsInfo`, `openLogsFolder` and `exportLogs` are offered (WEB-12: a browser has
 * none, so its page asks for none). Each flag is checked with both values. The
 * Background section appears only after the page reads its settings (an effect, which a server
 * render does not run), so both values of that check are in ../test/mount.browser.test.ts.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { installAppHost, resetAppHostForTests } from '../index'
import { createConsoleLogger } from '../console'
import { createTestHost, type TestHostOptions } from '../test'
import type { CrashReporter } from '../types'
import { InputErrorBoundary } from '../../components/app-shell/input/InputErrorBoundary'
import { FileThumbnail } from '../../components/right-sidebar/SessionFilesSection'
import AppSettingsPage from '../../pages/settings/AppSettingsPage'
import BrowserSettingsPage from '../../pages/settings/BrowserSettingsPage'
import { LibraryInstallList } from '../../pages/settings/LibraryInstallList'
import OutputSettingsPage from '../../pages/settings/OutputSettingsPage'
import { AppShellProvider, type AppShellContextType } from '../../context/AppShellContext'
import type { SessionFile } from '../../../shared/types'

// `bun test` runs every file in one process. When a file loaded React's production build first
// (scripts/artifact-kit-app.ts reads React's exports with NODE_ENV=production), React DOM's
// development server renderer fails on it, so the renderer of the same build is used.
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window
const originalConsoleError = console.error
const originalConsoleWarn = console.warn

function install(options: TestHostOptions = {}) {
  const host = createTestHost({ logger: quiet, ...options })
  // No storage in these renders: the screens fall back to their defaults
  // eslint-disable-next-line craft-agent/no-localstorage -- a stub of the window property, nothing is stored
  g.window = { electronAPI: host.api, localStorage: undefined }
  installAppHost(host)
  return host
}

beforeEach(() => resetAppHostForTests())
afterEach(() => {
  resetAppHostForTests()
  console.error = originalConsoleError
  console.warn = originalConsoleWarn
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('InputErrorBoundary', () => {
  test('reports a composer crash to the host crash reporter with the same tags and extra as before', () => {
    const captured: Array<{ error: unknown; context: unknown }> = []
    const crash: CrashReporter = { init: () => {}, captureException: (error, context) => { captured.push({ error, context }) } }
    install({ crash })
    const logged: unknown[][] = []
    console.error = (...args: unknown[]) => { logged.push(args) }

    const boundary = new InputErrorBoundary({ sessionId: 'session-1', resetKey: 'k', children: null })
    const error = new Error('draft could not be read')
    boundary.componentDidCatch(error, { componentStack: '\n    at Composer' })

    expect(captured).toEqual([{
      error,
      context: { tags: { errorSource: 'chat-input' }, extra: { sessionId: 'session-1', componentStack: '\n    at Composer' } },
    }])
    expect(logged).toEqual([['[InputErrorBoundary] Composer crashed:', error]])
  })

  test('a chat with no id is still reported, with sessionId undefined', () => {
    const captured: unknown[] = []
    install({ crash: { init: () => {}, captureException: (_error, context) => { captured.push(context) } } })
    console.error = () => {}
    new InputErrorBoundary({ resetKey: 'k', children: null }).componentDidCatch(new Error('x'), { componentStack: '' })
    expect(captured).toEqual([{ tags: { errorSource: 'chat-input' }, extra: { sessionId: undefined, componentStack: '' } }])
  })
})

describe('FileThumbnail', () => {
  const png: SessionFile = { name: 'chart.png', path: '/work/out/chart.png', type: 'file' }
  const svg: SessionFile = { name: 'logo.svg', path: '/work/logo.svg', type: 'file' }
  const notes: SessionFile = { name: 'notes.md', path: '/work/notes.md', type: 'file' }
  const render = (file: SessionFile) => renderToStaticMarkup(<FileThumbnail file={file} />)

  test('with local folders (desktop) an image loads through thumbnail://, as before', () => {
    install({ capabilities: { localFolders: true } })
    const html = render(png)
    expect(html).toContain(`src="thumbnail://thumb/${encodeURIComponent(png.path)}"`)
    // The desktop thumbnail protocol also previews svg
    expect(render(svg)).toContain('thumbnail://thumb/')
  })

  test('without local folders (web) no thumbnail:// address is used; the preview comes as a data URL later', () => {
    install({ capabilities: { localFolders: false } })
    const html = render(png)
    expect(html).not.toContain('thumbnail://')
    expect(html).not.toContain('<img')
    // The icon stays in place, ready to fade when the preview arrives
    expect(html).toContain('absolute inset-0')
    // An svg is drawn by the runner as a PNG (WEB-09): the same icon in place, still no thumbnail://
    const svgHtml = render(svg)
    expect(svgHtml).not.toContain('thumbnail://')
    expect(svgHtml).toContain('absolute inset-0')
  })

  test('a file that is no image shows its icon on both hosts', () => {
    install({ capabilities: { localFolders: true } })
    const desktop = render(notes)
    resetAppHostForTests()
    install({ capabilities: { localFolders: false } })
    const web = render(notes)
    expect(desktop).toBe(web)
    expect(desktop).not.toContain('<img')
  })
})

describe('Settings > App', () => {
  // The page's header menu reads the shell's context; nothing in it is called while rendering.
  // A server render warns about useLayoutEffect and the i18n instance no test loads: kept out of the output.
  const render = () => {
    console.error = () => {}
    console.warn = () => {}
    return renderToStaticMarkup(<AppShellProvider value={{} as AppShellContextType}><AppSettingsPage /></AppShellProvider>)
  }
  // Rows of the About section that only a host that updates the app has (keys, as no language is loaded)
  const UPDATE_ROWS = ['settings.about.checkForUpdates', 'settings.about.installVersion']

  test('appUpdates on: the update controls are shown', () => {
    install({ capabilities: { appUpdates: true } })
    const html = render()
    for (const key of UPDATE_ROWS) expect(html).toContain(key)
  })

  test('appUpdates off: no update control, the version row stays', () => {
    install({ capabilities: { appUpdates: false } })
    const html = render()
    for (const key of UPDATE_ROWS) expect(html).not.toContain(key)
    expect(html).toContain('settings.about.version')
  })

  // WEB-02: keep awake and the network proxy are the computer's; the web host hides their methods
  test('every method available (desktop): keep awake and the network proxy are shown, no notification note', () => {
    install()
    const html = render()
    expect(html).toContain('settings.power.keepScreenAwake')
    expect(html).toContain('settings.network.title')
    expect(html).not.toContain('notification-state-note')
  })

  test('keep awake and proxy methods hidden (web): neither is shown, the notification switches are', () => {
    install({ capabilities: { isMethodAvailable: name => name !== 'setKeepAwakeWhileRunning' && name !== 'setNetworkProxySettings' } })
    const html = render()
    expect(html).not.toContain('settings.power.keepScreenAwake')
    expect(html).not.toContain('settings.network.title')
    expect(html).toContain('settings.notifications.desktopNotifications')
  })

  // The master switch's state, from the first switch after its label
  const masterSwitch = (html: string) => {
    const tag = /settings\.notifications\.desktopNotifications[\s\S]*?(<button[^>]*role="switch"[^>]*>)/.exec(html)?.[1] ?? ''
    return /aria-checked="(true|false)"/.exec(tag)?.[1]
  }

  test('the browser not asked yet (default): the notification switch shows off, so turning it on asks', () => {
    install({ capabilities: { notificationState: () => 'default' } })
    expect(masterSwitch(render())).toBe('false')
    for (const state of ['granted', 'denied', undefined] as const) {
      resetAppHostForTests()
      install({ capabilities: state ? { notificationState: () => state } : {} })
      expect(masterSwitch(render())).toBe('true')
    }
  })

  test('the notification note follows notificationState: blocked, unsupported, or none', () => {
    install({ capabilities: { notificationState: () => 'denied' } })
    expect(render()).toContain('web.notifications.blocked')
    resetAppHostForTests()
    install({ capabilities: { notificationState: () => 'unsupported' } })
    expect(render()).toContain('web.notifications.unsupported')
    for (const state of ['granted', 'default'] as const) {
      resetAppHostForTests()
      install({ capabilities: { notificationState: () => state } })
      expect(render()).not.toContain('notification-state-note')
    }
  })
})

describe('Settings > Browser (WEB-08)', () => {
  const render = () => {
    console.error = () => {}
    console.warn = () => {}
    return renderToStaticMarkup(<AppShellProvider value={{} as AppShellContextType}><BrowserSettingsPage /></AppShellProvider>)
  }
  // Section titles (keys, as no language is loaded)
  const CHROME = 'settings.browser.agentBrowser'
  const COOKIES = 'settings.browser.importCookies'

  test('every method available (desktop): the person\'s own Chrome and cookie import are shown', () => {
    install()
    const html = render()
    expect(html).toContain(CHROME)
    expect(html).toContain(COOKIES)
  })

  test('the web app hides `chromeBrowser` and `browserCookies`: neither section is shown, the sites are', () => {
    install({ capabilities: { isMethodAvailable: name => !name.startsWith('chromeBrowser.') && !name.startsWith('browserCookies.') } })
    const html = render()
    expect(html).not.toContain(CHROME)
    expect(html).not.toContain(COOKIES)
    expect(html).toContain('settings.browser.title')
  })
})

describe('Settings > Output (WEB-12)', () => {
  const render = () => {
    console.error = () => {}
    console.warn = () => {}
    return renderToStaticMarkup(<AppShellProvider value={{} as AppShellContextType}><OutputSettingsPage /></AppShellProvider>)
  }
  // Keys, as no language is loaded
  const LOG_FILES = 'settings.output.logFiles'
  const EXPORT = 'settings.output.exportLogsDesc'
  const FOLDER = 'settings.output.nexgileLogsFolder'
  const OPEN = 'settings.output.openNexgileLogsFolder'

  test('every method available (desktop): the log files section with Export, the logs folder and its Open button', () => {
    install()
    const html = render()
    for (const key of [LOG_FILES, EXPORT, FOLDER, OPEN]) expect(html).toContain(key)
  })

  test('the web app hides the log file methods: no log files section, the MCP and hook output stays', () => {
    const hidden = new Set(['getLogsInfo', 'exportLogs', 'openLogsFolder'])
    install({ capabilities: { isMethodAvailable: name => !hidden.has(name) } })
    const html = render()
    for (const key of [LOG_FILES, EXPORT, FOLDER, OPEN]) expect(html).not.toContain(key)
    expect(html).toContain('settings.output.channel')
  })

  test('a host that lists the folders but cannot open them: the folder is shown with no Open button', () => {
    install({ capabilities: { isMethodAvailable: name => name !== 'openLogsFolder' } })
    const html = render()
    expect(html).toContain(FOLDER)
    expect(html).not.toContain(OPEN)
  })
})

describe('Settings > Skills: Install for me under the organisation\'s Skills Library', () => {
  const list = () => renderToStaticMarkup(<LibraryInstallList orgId="01a2a6bb-ca66-77d3-a4a9-453327db5c44" orgName="Acme" onChanged={async () => {}} />)

  test('the desktop offers it; the web app, whose library page installs a skill, leaves it out', () => {
    install()
    expect(list()).toContain('library-install-toggle')
    resetAppHostForTests()
    install({ capabilities: { isMethodAvailable: name => name !== 'getLibraryCatalog' && name !== 'setLibraryInstallForMe' } })
    expect(list()).toBe('')
  })
})
