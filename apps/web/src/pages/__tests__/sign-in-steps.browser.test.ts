/**
 * The steps of the sign-in page in Chromium, with the real page (fixtures/sign-in-entry.tsx) and answers of the test:
 * the email, the code, the company's own sign-in, and what each step says and where the keyboard is after it.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'

const FIXTURE = join(import.meta.dir, 'fixtures/sign-in-entry.tsx')
const BUILD_FIXTURE = join(import.meta.dir, '../../shell/__tests__/fixtures/build-fixture.ts')
const WEB = 'http://web.test'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[sign-in-steps.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('the steps of the sign-in page', () => {
  let outDir = ''

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'web-sign-in-'))
    const child = Bun.spawn([process.execPath, 'run', BUILD_FIXTURE, FIXTURE, outDir], { stdout: 'pipe', stderr: 'pipe' })
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
    if (code !== 0) throw new Error(`Bun.build failed:\n${stderr}`)
  }, 120_000)
  afterAll(() => rmSync(outDir, { recursive: true, force: true }))

  /** The page with the answers of a platform; `company` is the domain that signs its people in itself. */
  async function inPage(check: (page: Page, asked: string[]) => Promise<void>, { account = true, company = 'northwind.example', query = '', before = '' } = {}): Promise<void> {
    const page = await (browser as Browser).newPage({ viewport: { width: 1280, height: 900 } })
    const asked: string[] = []
    if (before) await page.addInitScript(before)
    await page.route(`${WEB}/**`, async (route) => {
      const url = new URL(route.request().url())
      const file = Bun.file(join(outDir, url.pathname))
      if (url.pathname === '/sign-in') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/sign-in-entry.js"></script></body></html>' })
      if (/\.(js|css)$/.test(url.pathname) && await file.exists()) return route.fulfill({ contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript', body: await file.text() })
      if (!url.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' })
      asked.push(url.pathname)
      if (url.pathname === '/api/v1/auth/methods') return route.fulfill({ json: { email: true, account } })
      if (url.pathname === '/api/v1/auth/sso/discover') return route.fulfill({ json: { method: (route.request().postDataJSON() as { email: string }).email.toLowerCase().endsWith(`@${company}`) ? 'sso' : 'default' } })
      if (url.pathname === '/api/v1/auth/email/start') return route.fulfill({ json: { expiresInSeconds: 600 } })
      // The company's sign-in: the browser stays on the page, as it does while the other page loads
      if (url.pathname === '/api/v1/auth/sign-in') return route.fulfill({ status: 204 })
      return route.fulfill({ status: 401, json: { error: { code: 'unauthenticated', message: 'Sign in.', requestId: 'req_test' } } })
    })
    try {
      await page.goto(`${WEB}/sign-in${query}`)
      await page.locator('[data-sign-in-email]').waitFor()
      await check(page, asked)
    } finally {
      await page.close()
    }
  }
  const heading = (page: Page) => page.getByRole('heading', { level: 1 }).textContent()
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
  const email = (page: Page) => page.getByLabel(en['web.signIn.email.label'])
  const asksForCode = (asked: string[]) => asked.filter(path => path.endsWith('/email/start')).length

  test('a code by email: the heading says where it went, the field has the keyboard, and "Use another email" goes back', async () => {
    await inPage(async (page) => {
      expect(await heading(page)).toBe(en['web.signIn.title'])
      await email(page).fill('ada@lovelace.example')
      await button(page, en['web.signIn.email.continue']).click()
      await page.locator('[data-sign-in-code]').waitFor()
      expect(await heading(page)).toBe(en['web.entry.verify'])
      expect(await page.locator('.auth-description').textContent()).toBe('We sent a code of 8 digits to ada@lovelace.example')
      expect(await page.locator('[data-sign-in-code] input').evaluate(field => field === document.activeElement)).toBe(true)
      // Nothing but the code on this step
      expect(await button(page, en['web.signIn.continue']).count()).toBe(0)
      expect(await page.locator('.auth-promise').count()).toBe(0)

      await button(page, en['web.signIn.code.changeEmail']).click()
      expect(await heading(page)).toBe(en['web.signIn.title'])
      expect(await email(page).inputValue()).toBe('ada@lovelace.example')
    })
  }, 60_000)

  test('loaded again while the code is on its way, as a phone does on the way back from the mail app: it still asks for that code', async () => {
    await inPage(async (page, asked) => {
      const isAt = async (step: 'email' | 'code') => {
        await page.reload()
        await page.locator(`[data-sign-in-${step}]`).waitFor()
      }
      await email(page).fill('ada@lovelace.example')
      // what was only typed was sent nowhere
      await isAt('email')
      await email(page).fill('ada@lovelace.example')
      await button(page, en['web.signIn.email.continue']).click()
      await page.locator('[data-sign-in-code]').waitFor()
      await isAt('code')
      expect(await heading(page)).toBe(en['web.entry.verify'])
      expect(await page.locator('.auth-description').textContent()).toBe('We sent a code of 8 digits to ada@lovelace.example')
      expect(await page.locator('[data-sign-in-code] input').evaluate(field => field === document.activeElement)).toBe(true)
      expect(asksForCode(asked)).toBe(1)
      // the page for another sign-in begins at its beginning, and the first one goes on
      await page.goto(`${WEB}/sign-in?returnTo=%2Fo%2Fother`)
      await page.locator('[data-sign-in-email]').waitFor()
      await page.goto(`${WEB}/sign-in`)
      await page.locator('[data-sign-in-code]').waitFor()
      // another address was asked for, or the code is over
      await button(page, en['web.signIn.code.changeEmail']).click()
      await isAt('email')
      await email(page).fill('ada@lovelace.example')
      await button(page, en['web.signIn.email.continue']).click()
      await page.locator('[data-sign-in-code]').waitFor()
      await page.clock.install({ time: Date.now() + 600_000 })
      await isAt('email')
    })
  }, 60_000)

  test('a browser that keeps no cookies: the page says so before the first try, and not that the sign-in began in another browser', async () => {
    const query = '?error=binding_mismatch'
    const words = en['web.signIn.noCookies'].replace('{{host}}', 'web.test')
    const said = async (page: Page) => (await page.getByRole('alert').allTextContents()).filter(Boolean)
    // some browsers say that they keep none, and some only do not keep them
    for (const before of ["Object.defineProperty(Navigator.prototype, 'cookieEnabled', { get: () => false })", "Object.defineProperty(Document.prototype, 'cookie', { get: () => '', set() {} })"]) {
      await inPage(async (page) => {
        await page.getByText(words).waitFor()
        expect(await said(page)).toEqual([words])
      }, { query, before })
    }
    await inPage(async (page) => {
      await page.getByText(en['web.signIn.error.binding_mismatch']).waitFor()
      expect(await said(page)).toEqual([en['web.signIn.error.binding_mismatch']])
      // nothing of the question stays in the browser
      expect(await page.evaluate(() => document.cookie)).toBe('')
    }, { query })
  }, 60_000)

  test('a company with its own sign-in: the page names the typed domain and goes there; back again, a code is offered', async () => {
    await inPage(async (page, asked) => {
      await email(page).fill('Priya@Northwind.example')
      const gone = page.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/auth/sign-in')
      await button(page, en['web.signIn.company.ask']).click()
      await page.locator('[data-sign-in-company]').waitFor()
      expect(new URL((await gone).url()).searchParams.get('loginHint')).toBe('Priya@Northwind.example')
      expect(await heading(page)).toBe('northwind.example signs you in')
      expect(await button(page, en['web.signIn.company.code']).count()).toBe(0)

      await button(page, en['web.signIn.code.changeEmail']).click()
      await button(page, en['web.signIn.email.continue']).click()
      await button(page, en['web.signIn.company.code']).waitFor()
      // The second time it waits for the person
      expect(asked.filter(path => path === '/api/v1/auth/sign-in')).toHaveLength(1)
      expect(asksForCode(asked)).toBe(0)
      await button(page, en['web.signIn.company.code']).click()
      await page.locator('[data-sign-in-code]').waitFor()
      expect(asksForCode(asked)).toBe(1)
    })
  }, 60_000)

  test('"Use company single sign-on" without an address asks for it; with one of no company it says so and sends no code', async () => {
    await inPage(async (page, asked) => {
      await button(page, en['web.signIn.company.ask']).click()
      expect(await page.getByText(en['web.signIn.company.needsEmail']).isVisible()).toBe(true)
      expect(await email(page).evaluate(field => field === document.activeElement)).toBe(true)
      expect(asked).not.toContain('/api/v1/auth/sso/discover')

      await email(page).fill('ada@lovelace.example')
      await button(page, en['web.signIn.company.ask']).click()
      await page.getByRole('alert').getByText('We found no company sign-in for lovelace.example.').waitFor()
      expect(asksForCode(asked)).toBe(0)
      expect(await page.locator('[data-sign-in-email]').count()).toBe(1)
    })
  }, 60_000)

  test('the three products stand beside the form for everybody; their pictures are not read out', async () => {
    await inPage(async (page) => {
      const products = page.locator('[data-auth-products]')
      expect(await products.locator('.auth-product strong').allTextContents()).toEqual([en['web.shell.products.agents'], en['web.shell.products.specs'], en['web.shell.products.studio']])
      expect(await products.locator('.auth-example:not([aria-hidden="true"])').count()).toBe(0)
      // By email the page is also the way in for somebody new: no second page to choose
      expect(await page.getByText(en['web.signIn.descriptionEmail']).isVisible()).toBe(true)
      expect(await page.getByRole('link', { name: en['web.signIn.signUpLink'] }).count()).toBe(0)
      expect(await button(page, en['web.signIn.continue']).count()).toBe(0)
    }, { account: false })
  }, 60_000)

  test('a sidebar of the browser leaves the page its size; enlarged by the browser, it keeps the size it had', async () => {
    await inPage(async (page) => {
      const button = page.getByRole('button', { name: en['web.signIn.email.continue'], exact: true })
      /** What stands on the screen when the window has this size around the page and the browser enlarges by `zoom`. */
      const height = async (outer: [width: number, height: number], [width, height]: [width: number, height: number], zoom = 1) => {
        await page.evaluate(([outerWidth, outerHeight]) => {
          Object.defineProperty(window, 'outerWidth', { value: outerWidth, configurable: true })
          Object.defineProperty(window, 'outerHeight', { value: outerHeight, configurable: true })
        }, outer)
        await page.setViewportSize({ width: Math.round(width / zoom), height: Math.round(height / zoom) })
        await page.evaluate(() => new Promise(done => { window.dispatchEvent(new Event('resize')); requestAnimationFrame(() => requestAnimationFrame(done)) }))
        return (await button.boundingBox())!.height * zoom
      }
      const usual = await height([1280, 988], [1280, 900])
      expect(usual).toBeGreaterThanOrEqual(24)
      expect(await height([1600, 988], [1280, 900])).toBe(usual)
      // Letters are not drawn at every size: a tenth less or more is no difference
      expect(Math.abs(await height([1280, 988], [1280, 900], 1.25) / usual - 1)).toBeLessThan(0.1)
      // The sidebar is closed and the page not enlarged any more
      expect(await height([1280, 988], [1280, 900])).toBe(usual)
    })
  }, 60_000)
})
