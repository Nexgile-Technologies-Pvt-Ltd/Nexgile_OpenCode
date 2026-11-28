/**
 * Finds the browsers and profiles on this computer that cookies can be imported from
 * (issue #74, CW-52): Google Chrome, Microsoft Edge and Mozilla Firefox, on macOS, Windows and Linux.
 *
 * Everything here reads the disk only; nothing is decrypted or copied. Paths come from
 * `CookieSourceEnv` so tests can point the lookup at a temporary home folder.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join, isAbsolute } from 'path'
import type { CookieImportBrowser, CookieImportSource } from '@nexgile/app-ui/shared/cookie-import-types'

export interface CookieSourceEnv {
  platform: NodeJS.Platform
  home: string
  /** %LOCALAPPDATA% (Windows) */
  localAppData?: string
  /** %APPDATA% (Windows) */
  appData?: string
}

export function currentCookieSourceEnv(home: string): CookieSourceEnv {
  return {
    platform: process.platform,
    home,
    localAppData: process.env.LOCALAPPDATA,
    appData: process.env.APPDATA,
  }
}

export const BROWSER_NAMES: Record<CookieImportBrowser, string> = {
  chrome: 'Google Chrome',
  edge: 'Microsoft Edge',
  firefox: 'Mozilla Firefox',
}

/** The folder holding a Chromium browser's profiles ("User Data" on Windows). */
export function chromiumUserDataDir(browser: 'chrome' | 'edge', env: CookieSourceEnv): string | null {
  const { platform, home } = env
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', browser === 'chrome' ? 'Google/Chrome' : 'Microsoft Edge')
  }
  if (platform === 'win32') {
    const local = env.localAppData ?? join(home, 'AppData', 'Local')
    return browser === 'chrome' ? join(local, 'Google', 'Chrome', 'User Data') : join(local, 'Microsoft', 'Edge', 'User Data')
  }
  return join(home, '.config', browser === 'chrome' ? 'google-chrome' : 'microsoft-edge')
}

/** Folders that may hold Firefox's profiles.ini (the snap and flatpak builds keep their own). */
export function firefoxRootDirs(env: CookieSourceEnv): string[] {
  const { platform, home } = env
  if (platform === 'darwin') return [join(home, 'Library', 'Application Support', 'Firefox')]
  if (platform === 'win32') return [join(env.appData ?? join(home, 'AppData', 'Roaming'), 'Mozilla', 'Firefox')]
  return [
    join(home, '.mozilla', 'firefox'),
    join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox'),
    join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'),
  ]
}

/** Newer Chromium builds keep cookies under Network/, older ones at the profile root. */
export function chromiumCookieDb(profileDir: string): string | null {
  for (const candidate of [join(profileDir, 'Network', 'Cookies'), join(profileDir, 'Cookies')]) {
    if (isFile(candidate)) return candidate
  }
  return null
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>
  } catch {
    return null
  }
}

function listChromiumSources(browser: 'chrome' | 'edge', env: CookieSourceEnv): CookieImportSource[] {
  const userDataDir = chromiumUserDataDir(browser, env)
  if (!userDataDir || !existsSync(userDataDir)) return []

  // Profile names as the browser shows them, from Local State
  const localState = readJson(join(userDataDir, 'Local State'))
  const infoCache = ((localState?.profile as Record<string, unknown> | undefined)?.info_cache ?? {}) as Record<string, { name?: string }>

  let entries: string[] = []
  try {
    entries = readdirSync(userDataDir)
  } catch {
    return []
  }
  const profileDirs = entries
    .filter(name => name === 'Default' || /^Profile \d+$/.test(name) || name in infoCache)
    .sort((a, b) => (a === 'Default' ? -1 : b === 'Default' ? 1 : a.localeCompare(b, undefined, { numeric: true })))

  const sources: CookieImportSource[] = []
  for (const dirName of profileDirs) {
    const profileDir = join(userDataDir, dirName)
    const cookieDb = chromiumCookieDb(profileDir)
    if (!cookieDb) continue
    sources.push({
      id: `${browser}:${dirName}`,
      browser,
      browserName: BROWSER_NAMES[browser],
      profileName: infoCache[dirName]?.name || dirName,
      profilePath: profileDir,
    })
  }
  return sources
}

interface IniSection { name: string; values: Record<string, string> }

export function parseIni(text: string): IniSection[] {
  const sections: IniSection[] = []
  let current: IniSection | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith(';') || line.startsWith('#')) continue
    const header = /^\[(.+)\]$/.exec(line)
    if (header) {
      current = { name: header[1]!, values: {} }
      sections.push(current)
      continue
    }
    const eq = line.indexOf('=')
    if (current && eq > 0) current.values[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
  }
  return sections
}

function listFirefoxSources(env: CookieSourceEnv): CookieImportSource[] {
  const sources: CookieImportSource[] = []
  const seen = new Set<string>()
  for (const root of firefoxRootDirs(env)) {
    let ini: string
    try {
      ini = readFileSync(join(root, 'profiles.ini'), 'utf-8')
    } catch {
      continue
    }
    const sections = parseIni(ini)
    // The profile the browser opens by default goes first
    const installDefaults = new Set(sections.filter(s => s.name.startsWith('Install')).map(s => s.values.Default).filter(Boolean))
    const profiles = sections
      .filter(s => /^Profile\d+$/.test(s.name) && s.values.Path)
      .map(s => {
        const relative = s.values.IsRelative !== '0' && !isAbsolute(s.values.Path!)
        const profileDir = relative ? join(root, ...s.values.Path!.split('/')) : s.values.Path!
        const isDefault = installDefaults.has(s.values.Path!) || s.values.Default === '1'
        return { name: s.values.Name || s.values.Path!, profileDir, isDefault }
      })
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
    for (const profile of profiles) {
      if (seen.has(profile.profileDir) || !isFile(join(profile.profileDir, 'cookies.sqlite'))) continue
      seen.add(profile.profileDir)
      sources.push({
        id: `firefox:${profile.profileDir}`,
        browser: 'firefox',
        browserName: BROWSER_NAMES.firefox,
        profileName: profile.name,
        profilePath: profile.profileDir,
      })
    }
  }
  return sources
}

/** Every browser profile on this computer with a cookie store, Chrome first, then Edge, then Firefox. */
export function listCookieSources(env: CookieSourceEnv): CookieImportSource[] {
  return [
    ...listChromiumSources('chrome', env),
    ...listChromiumSources('edge', env),
    ...listFirefoxSources(env),
  ]
}
