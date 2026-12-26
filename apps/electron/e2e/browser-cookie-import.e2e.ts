/**
 * CW-52 (issue #74): import cookies from Chrome, Edge or Firefox into the built-in browser.
 *
 * The test's home folder gets a Chrome and a Firefox profile with real cookie databases (Chrome's
 * values encrypted the way Chrome on Linux, macOS or Windows does it). The user imports them from
 * Settings › Browser, and the built-in browser then sends those cookies to a local site.
 * Decryption keys for macOS (Keychain) and Windows (DPAPI) come from the OS, so on those systems the
 * Chrome profile is written with plain-text values; the Firefox import is the same everywhere.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { writeChromiumProfile, writeFirefoxProfiles } from '../src/main/browser-cookie-import/fixtures'
import type { CookieSourceEnv } from '../src/main/browser-cookie-import/sources'

let llm: FakeLlmServer
let site: Server
let siteUrl: string
const seenCookies: string[] = []

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
  seenCookies.length = 0
  site = createServer((req, res) => {
    seenCookies.push(req.headers.cookie ?? '')
    res.setHeader('content-type', 'text/html')
    res.end(`<title>Cookie echo</title><p id="cookies">${req.headers.cookie ?? ''}</p>`)
  })
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve))
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`
})

test.afterEach(async () => {
  await llm.close()
  await new Promise<void>(resolve => site.close(() => resolve()))
})

async function openBrowserSettings(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Settings' }).first().click()
  await window.getByText('Browser', { exact: true }).first().click()
  await expect(window.getByText('Import cookies', { exact: true }).first()).toBeVisible()
}

async function chooseSource(window: Page, label: string): Promise<void> {
  await window.getByRole('button', { name: 'Import from' }).click()
  // Each option reads "<browser> · <profile>" followed by the profile's folder
  // (the menu's own button is named by the choice it shows too, and has no pressed state)
  await window.locator('button[aria-pressed]').filter({ hasText: label }).click()
}

test('imports cookies from Chrome and Firefox into the built-in browser (CW-52)', async ({ profile, launch }) => {
  const env: CookieSourceEnv = {
    platform: process.platform,
    home: profile.home,
    localAppData: `${profile.home}/AppData/Local`,
    appData: `${profile.home}/AppData/Roaming`,
  }
  const inAYear = Math.floor(Date.now() / 1000) + 365 * 86_400
  const encrypted = process.platform === 'linux'
  writeChromiumProfile({
    browser: 'chrome',
    env,
    profileName: 'Work',
    hostDigest: true,
    cookies: [
      { host: '127.0.0.1', name: 'chrome_session', value: 'from-chrome', httpOnly: true, sameSite: 1, expires: inAYear, plain: !encrypted },
      { host: '.other.test', name: 'other', value: 'x', expires: inAYear, plain: !encrypted },
    ],
  })
  writeFirefoxProfiles({ env, profiles: [{ name: 'default-release', path: 'e2e.default-release', isDefault: true, cookies: [
    { host: '127.0.0.1', name: 'firefox_pref', value: 'from-firefox', sameSite: 1, expires: inAYear },
    { host: '.mozilla.org', name: 'skipped_by_filter', value: 'x', expires: inAYear },
  ] }] })

  // Windows finds the browsers' profiles under %LOCALAPPDATA% and %APPDATA%: the test's, not the user's
  const running = await launch(process.platform === 'win32' ? { env: { LOCALAPPDATA: env.localAppData!, APPDATA: env.appData! } } : {})
  const { window, app } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await openBrowserSettings(window)

  // Chrome, every site
  await chooseSource(window, 'Google Chrome · Work')
  await window.getByRole('button', { name: 'Import cookies' }).click()
  await expect(window.getByRole('status').filter({ hasText: 'Cookies imported' })).toHaveText('Done. Cookies imported: 2. Sites: 2.')

  // Firefox, one site only
  await chooseSource(window, 'Mozilla Firefox · default-release')
  await window.getByPlaceholder('github.com, google.com').fill('127.0.0.1')
  await window.getByRole('button', { name: 'Import cookies' }).click()
  await expect(window.getByRole('status').filter({ hasText: 'Cookies imported' })).toHaveText('Done. Cookies imported: 1. Sites: 1.')

  // The built-in browser now sends both cookies: load the site in a page of its own session
  const pageText = await app.evaluate(async ({ BrowserWindow, session }, url) => {
    const win = new BrowserWindow({ show: false, webPreferences: { session: session.fromPartition('persist:browser-pane') } })
    await win.loadURL(url)
    const text = await win.webContents.executeJavaScript('document.getElementById("cookies").textContent')
    win.destroy()
    return text as string
  }, siteUrl)
  expect(pageText).toContain('chrome_session=from-chrome')
  expect(pageText).toContain('firefox_pref=from-firefox')
  expect(seenCookies.at(-1)).toContain('chrome_session=from-chrome')

  // The imported cookies keep their attributes and survive a restart
  await app.close()
  const second = await launch()
  const stored = await second.app.evaluate(async ({ session }) => {
    const cookies = await session.fromPartition('persist:browser-pane').cookies.get({})
    return cookies.map(c => ({ name: c.name, domain: c.domain, httpOnly: c.httpOnly, sameSite: c.sameSite }))
  })
  expect(stored).toEqual(expect.arrayContaining([
    { name: 'chrome_session', domain: '127.0.0.1', httpOnly: true, sameSite: 'lax' },
    { name: 'other', domain: '.other.test', httpOnly: false, sameSite: 'unspecified' },
    { name: 'firefox_pref', domain: '127.0.0.1', httpOnly: false, sameSite: 'lax' },
  ]))
  expect(stored.some(c => c.name === 'skipped_by_filter')).toBe(false)
  expect(running.pageErrors).toEqual([])
})
