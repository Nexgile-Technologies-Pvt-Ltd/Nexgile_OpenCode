/**
 * The browser tests' shared Chromium (DSK-13): one browser per `bun test` process, each file closing only
 * what it opened. Skips where Playwright's Chromium is not installed, like the other browser tests.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import type { Browser } from 'playwright'
import { launchTestBrowser, releaseTestBrowser } from './test-browser'

let browser: Browser | null = null
beforeAll(async () => {
  try {
    browser = await launchTestBrowser()
  } catch {
    browser = null
  }
})
afterAll(async () => {
  await releaseTestBrowser(browser)
})

describe('launchTestBrowser', () => {
  it('gives every caller the same browser, also callers that ask at the same time', async () => {
    if (!browser) return
    const [a, b] = await Promise.all([launchTestBrowser(), launchTestBrowser()])
    expect(a).toBe(browser)
    expect(b).toBe(browser)
  })

  it('finds the browser through another copy of the module', async () => {
    if (!browser) return
    // The browser tests import the helper with and without ".ts"; a second module instance must not launch again
    const copy = await import(`./test-browser.ts?copy=${Date.now()}`)
    expect(await copy.launchTestBrowser()).toBe(browser)
  })
})

describe('releaseTestBrowser', () => {
  it('closes the contexts and pages a file opened and leaves the browser running', async () => {
    if (!browser) return
    const context = await browser.newContext()
    await context.newPage()
    await browser.newPage()
    expect(browser.contexts().length).toBe(2)
    await releaseTestBrowser(browser)
    expect(browser.contexts()).toEqual([])
    expect(browser.isConnected()).toBe(true)
    // and the next file can draw a page in it
    const page = await browser.newPage()
    await page.setContent('<p>still here</p>')
    expect(await page.textContent('p')).toBe('still here')
    await page.close()
  })

  it('does nothing without a browser', async () => {
    await releaseTestBrowser(null)
    await releaseTestBrowser(undefined)
  })
})
