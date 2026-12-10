/**
 * WEB-12 step 4: the person's OS and the host's OS. Paths and shell commands follow the host (FND-03's
 * `filesPlatform`: the runner, a Linux container, in the web app); shortcut labels follow the person's computer.
 *
 * - On desktop every value is what it was: for `MacIntel`, `Win32` and `Linux x86_64` the desktop host's
 *   `filesPlatform` gives the separator and basename the old code derived from `navigator.platform`.
 * - In a browser on Windows with the web host (`posix`): `/` separates, a backslash is part of a name, and the title
 *   row reserves no caption space (no window controls). The browser test of the same: apps/web/e2e/browsers.e2e.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { installAppHost, resetAppHostForTests } from '../../host'
import { createConsoleLogger } from '../../host/console'
import { desktopFilesPlatform } from '../../host/desktop/capabilities'
import { createTestHost } from '../../host/test'
import { TITLE_BAR_OVERLAY_WIDTH } from '../../../shared/window-chrome'
import { windowControlInsets } from '../../components/app-shell/TitleBar'
import { formatPathForDisplay } from '../../components/app-shell/input/WorkingDirectorySelector'
import * as platform from '../platform'

const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const PATHS = ['/Users/alice/projects', '/data/workspace/acme/app', 'C:\\Users\\me\\x.ts', 'C:/Users/me/x.ts', 'D:\\repo', 'name\\with\\backslash', '']

/** What lib/platform.ts gave before WEB-12, from navigator.platform alone */
function before(navigatorPlatform: string) {
  const windows = navigatorPlatform.toLowerCase().includes('win')
  return {
    PATH_SEP: windows ? '\\' : '/',
    basename: (path: string) => (windows ? path.split(/[\\/]/) : path.split('/')).pop() || '',
  }
}

afterEach(() => {
  resetAppHostForTests()
})

describe('on desktop nothing changes', () => {
  test.each(['MacIntel', 'Win32', 'Linux x86_64'])('navigator.platform %p: the desktop host gives the old separator and basenames', (navigatorPlatform) => {
    const old = before(navigatorPlatform)
    platform.setHostFilesPlatform(desktopFilesPlatform(navigatorPlatform))
    expect(platform.HOST_PATH_SEP).toBe(old.PATH_SEP)
    expect(platform.hostIsWindows).toBe(navigatorPlatform === 'Win32')
    for (const path of PATHS) expect(platform.getPathBasename(path)).toBe(old.basename(path))
  })

  test.each([
    [true, false, { stoplight: 86, caption: 0 }],
    [false, true, { stoplight: 0, caption: TITLE_BAR_OVERLAY_WIDTH }],
    [false, false, { stoplight: 0, caption: 0 }],
  ] as const)('the desktop window (macOS %p, Windows %p) keeps its title row insets', (mac, windows, insets) => {
    expect(windowControlInsets(mac, windows, true)).toEqual(insets)
  })
})

describe('in a browser the host is the runner', () => {
  test('a browser on Windows with the web host: / separates, a backslash is part of a name, the person stays on Windows', () => {
    installAppHost(createTestHost({ logger: quiet, filesPlatform: 'posix', capabilities: { windowControls: false } }))
    expect(platform.hostIsWindows).toBe(false)
    expect(platform.HOST_PATH_SEP).toBe('/')
    expect(platform.getPathBasename('/data/workspace/acme/app')).toBe('app')
    expect(platform.getPathBasename('C:\\Users\\me\\x.ts')).toBe('C:\\Users\\me\\x.ts')
    expect(formatPathForDisplay('/data/workspace/acme/app', '/data/workspace')).toBe('in acme/app')
    expect(formatPathForDisplay('/data/workspace', '/data/workspace')).toBe('in /')
    // The person's OS is what navigator.platform says, whatever the host
    expect(platform.isWindows).toBe(before(globalThis.navigator?.platform ?? '').PATH_SEP === '\\')
  })

  test('no title row space for window controls on any OS', () => {
    expect(windowControlInsets(true, false, false)).toEqual({ stoplight: 0, caption: 0 })
    expect(windowControlInsets(false, true, false)).toEqual({ stoplight: 0, caption: 0 })
  })

  test('a Windows host (desktop on Windows) splits on either separator and shows paths with a backslash', () => {
    installAppHost(createTestHost({ logger: quiet, filesPlatform: 'win32' }))
    expect(platform.hostIsWindows).toBe(true)
    expect(platform.HOST_PATH_SEP).toBe('\\')
    expect(platform.getPathBasename('C:\\Users\\me\\x.ts')).toBe('x.ts')
    expect(platform.getPathBasename('C:/Users/me/x.ts')).toBe('x.ts')
    expect(formatPathForDisplay('C:\\Users\\me\\proj', 'C:\\Users\\me')).toBe('in proj')
  })

  test('the values are live: installing a host changes them for importers, the test reset puts the person\'s OS back', () => {
    const person = platform.isWindows
    installAppHost(createTestHost({ logger: quiet, filesPlatform: person ? 'posix' : 'win32' }))
    expect(platform.hostIsWindows).toBe(!person)
    resetAppHostForTests()
    expect(platform.hostIsWindows).toBe(person)
    expect(platform.HOST_PATH_SEP).toBe(platform.PATH_SEP)
  })
})
