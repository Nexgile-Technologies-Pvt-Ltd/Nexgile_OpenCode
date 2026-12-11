/**
 * Launches the real desktop app for an end-to-end test, with every place it
 * keeps state pointed at a throwaway folder, so tests never touch (or depend
 * on) the developer's own Nexgile Code setup and never collide with a copy of
 * the app that is already running.
 */
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const APP_DIR = join(REPO_ROOT, 'apps', 'electron')

/**
 * Makes `app.getPath('documents' | 'downloads')` throw in the running app, as Electron does on
 * Windows when a known folder can't be resolved (e.g. it points at a missing location).
 */
export async function breakKnownFolders(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp }) => {
    const original = electronApp.getPath.bind(electronApp)
    electronApp.getPath = ((name: Parameters<typeof electronApp.getPath>[0]) => {
      if (name === 'documents' || name === 'downloads') throw new Error(`Failed to get '${name}' path`)
      return original(name)
    }) as typeof electronApp.getPath
  })
}

/** Path of the Electron binary installed by the `electron` package. */
function electronBinary(): string {
  const require = createRequire(import.meta.url)
  return require('electron') as unknown as string
}

/** A fresh, isolated place for one simulated user's data. Reuse it across launches to test restarts. */
export interface AppProfile {
  /** Stands in for the user's home folder (HOME / USERPROFILE). */
  home: string
  /** NEXGILE_CONFIG_DIR: config, workspaces, sessions, credentials. */
  configDir: string
  /** Electron's userData folder (window state, local storage, single-instance lock). */
  userDataDir: string
  dispose(): void
}

export interface ProfileOptions {
  /**
   * Put the profile (and so its home folder) outside every folder the app counts as a temp folder,
   * as a real user's home is. The app treats the temp folders as connected: `/tmp` off Windows
   * (since 069ae7642, DSK-12) and `%LOCALAPPDATA%\Temp` on Windows (folder-scope.ts
   * `tempFolders()`). The test runner's own temp folder is one of them on Linux and on the Windows
   * runner, so a home there is "inside" the connected folders and the folder confinement prompts
   * (CW-41) never show, in any mode (#562).
   */
  outsideTemp?: boolean
}

/**
 * Where a profile that must stay out of the temp folders is made (`ProfileOptions.outsideTemp`).
 * Linux and macOS: `/var/tmp`, which the app does not count as temp; it is short, as it must be
 * (Chromium's SingletonSocket under the app's temp folder in the profile must fit a Unix socket
 * path, about 104 bytes). Windows: CI's `RUNNER_TEMP` (`D:\a\_temp` on GitHub, on another drive
 * than the user's temp folder), else the user's profile folder; either only when it is outside
 * %TEMP%, %TMP% and %LOCALAPPDATA%\Temp.
 */
function profileRootOutsideTemp(): string {
  if (process.platform !== 'win32') {
    mkdirSync('/var/tmp', { recursive: true })
    return '/var/tmp'
  }
  const temps = [process.env.TEMP, process.env.TMP, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Temp'), tmpdir()]
    .filter((dir): dir is string => !!dir)
    .map(dir => resolve(dir))
  const insideTemp = (dir: string) => temps.some(temp => {
    const rel = relative(temp.toLowerCase(), resolve(dir).toLowerCase())
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  })
  const root = [process.env.RUNNER_TEMP, homedir()].find(dir => !!dir && !insideTemp(dir))
  if (!root) throw new Error(`No folder outside the temp folders for the test profile (${temps.join(', ')})`)
  return root
}

export function createProfile(options: ProfileOptions = {}): AppProfile {
  const base = mkdtempSync(join(options.outsideTemp ? profileRootOutsideTemp() : tmpdir(), 'nexgile-e2e-'))
  // A real user's home folder always exists: tests that save there (exports) and the app's
  // first-run setup must not fail on a missing folder (Windows creates nothing in it).
  const home = join(base, 'home')
  mkdirSync(home, { recursive: true })
  return {
    home,
    configDir: join(base, 'config'),
    userDataDir: join(base, 'user-data'),
    // On Windows, Chromium's GPU and network processes can hold their caches in user-data for some
    // seconds after the app has quit
    dispose: () => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }),
  }
}

export interface RunningApp {
  app: ElectronApplication
  window: Page
  /** Uncaught exceptions thrown in the main window's renderer. */
  pageErrors: Error[]
  /** Main-process stdout/stderr, attached to the report when a test fails. */
  mainLog: string[]
}

export interface LaunchOptions {
  /** Extra environment variables for the app process. */
  env?: Record<string, string>
  /** Extra command-line arguments, e.g. a nexgilecode:// link the app is launched with. */
  args?: string[]
}

/**
 * NEXGILE_E2E_APP_EXECUTABLE runs the tests against an installed, packaged app
 * instead of the build in apps/electron/dist (issue #88), e.g.
 * /opt/nexgile-code/nexgile-code after installing the .deb, .rpm or .pacman.
 */
export const INSTALLED_APP = process.env.NEXGILE_E2E_APP_EXECUTABLE?.trim() || null

export async function launchApp(profile: AppProfile, options: LaunchOptions = {}): Promise<RunningApp> {
  const args = [...(INSTALLED_APP ? [] : [APP_DIR]), `--user-data-dir=${profile.userDataDir}`]
  // GitHub's Linux runners (and most containers) can't use Chromium's setuid sandbox. NEXGILE_E2E_CHROMIUM_SANDBOX=1
  // keeps it, for an installed package whose AppArmor profile lets it make user namespaces (DSK-03).
  if (process.platform === 'linux' && process.env.NEXGILE_E2E_CHROMIUM_SANDBOX !== '1') args.push('--no-sandbox')
  // macOS: the unsigned development build asks the Keychain for its encryption key at start (cookies, and the
  // credential store's safeStorage check), and the Keychain answers with a dialog nobody can click on a runner, so
  // the window never shows and electron.launch times out (DSK-12). Chromium's mock keychain answers at once, as in
  // Electron's own tests (electron/electron#53790). NEXGILE_E2E_REAL_KEYCHAIN=1 keeps the real Keychain (by hand).
  if (process.platform === 'darwin' && process.env.NEXGILE_E2E_REAL_KEYCHAIN !== '1') args.push('--use-mock-keychain')
  if (options.args) args.push(...options.args)

  const app = await electron.launch({
    executablePath: INSTALLED_APP ?? electronBinary(),
    args,
    // Playwright itself adds --no-sandbox on Linux unless chromiumSandbox is true, so the switch above is not the
    // only one to leave out (the AppArmor job on 7daa8c307 found the app with --no-sandbox all the same)
    chromiumSandbox: process.platform === 'linux' && process.env.NEXGILE_E2E_CHROMIUM_SANDBOX === '1',
    // An unpackaged app resolves its helper processes (Pi agent server,
    // interceptor) from the working directory, as `bun run electron:start` does.
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      HOME: profile.home,
      ...(process.platform === 'win32' ? { USERPROFILE: profile.home } : {}),
      // Linux: XDG folders (e.g. the launch-at-login autostart entry) stay in the profile too.
      ...(process.platform === 'linux' ? { XDG_CONFIG_HOME: join(profile.home, '.config') } : {}),
      NEXGILE_CONFIG_DIR: profile.configDir,
      // Don't open file-manager windows (Export logs, Open logs folder) during tests
      NEXGILE_E2E: '1',
      ...options.env,
    },
    timeout: 90_000,
  })

  // Windows and macOS: Electron reads Home, Desktop, Documents and Downloads from the OS account (the
  // profile on Windows, NSHomeDirectory on macOS), not from USERPROFILE or HOME, so exports and downloads
  // would land in the real user's folders (on the macOS runner Export logs wrote to /Users/runner, DSK-12).
  // Point them at the test home, as HOME already does on Linux.
  if (process.platform === 'win32' || process.platform === 'darwin') {
    const folders = { desktop: 'Desktop', documents: 'Documents', downloads: 'Downloads' } as const
    for (const folder of Object.values(folders)) mkdirSync(join(profile.home, folder), { recursive: true })
    await app.evaluate(({ app: electronApp }, { home, folders }) => {
      electronApp.setPath('home', home)
      for (const [name, folder] of Object.entries(folders)) electronApp.setPath(name as 'desktop', folder)
    }, { home: profile.home, folders: Object.fromEntries(Object.entries(folders).map(([name, folder]) => [name, join(profile.home, folder)])) })
  }

  const mainLog: string[] = []
  app.process().stdout?.on('data', chunk => mainLog.push(String(chunk)))
  app.process().stderr?.on('data', chunk => mainLog.push(String(chunk)))

  const window = await app.firstWindow()
  // The app asks for 1400 x 900, which Linux's 1440 x 900 xvfb screen gives. The macOS and Windows runner screens are
  // 1024 x 768 (work areas 1024 x 677 and 1024 x 720) and the window was cut to that, so side panels covered the chat
  // and its buttons there (DSK-12, branch runs 46649632011 and 46655890748). A size set after the window opens is
  // kept on Windows; macOS 26 cuts it to the screen unless the window may be larger than the screen, which the app
  // allows under NEXGILE_E2E (window-manager.ts, run 48471393456).
  await app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const area = screen.getPrimaryDisplay().workAreaSize
    if (!win || (area.width >= 1400 && area.height >= 900)) return
    const { width, height } = win.getBounds()
    if (width < 1400 || height < 900) win.setSize(Math.max(width, 1400), Math.max(height, 900))
  }).catch(() => {})
  const pageErrors: Error[] = []
  window.on('pageerror', error => pageErrors.push(error))
  await window.waitForLoadState('domcontentloaded')

  return { app, window, pageErrors, mainLog }
}
