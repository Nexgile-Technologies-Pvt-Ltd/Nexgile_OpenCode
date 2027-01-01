/**
 * WEB-12 step 5, forms: submitting a form with errors moves focus to the first invalid field and shows a summary with
 * `role="alert"`; each error stays linked to its field (`aria-describedby`, `aria-invalid`). In headless Chromium with
 * the fixture bundled as the shell's browser tests do (fixtures/forms-entry.tsx):
 *
 * - the real new-organisation page, whose own checks fail before any request;
 * - a form whose errors show only from the render after the submit (`show(true)` focuses the first one then).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { fieldsInError } from '../error-summary'

const FIXTURE = join(import.meta.dir, 'fixtures/forms-entry.tsx')
const BUILD_FIXTURE = join(import.meta.dir, '../../shell/__tests__/fixtures/build-fixture.ts')
const NO_CHROMIUM = 'Chromium is not installed: run npx playwright install chromium'
const PAGE_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Nexgile Code</title></head>'
  + '<body><div id="root"></div><script type="module" src="/forms-entry.js"></script></body></html>'
const words = en as Record<string, string>
const item = (label: string, message: string) => words['web.forms.errorItem']!.replace('{{label}}', label).replace('{{message}}', message)

describe('fieldsInError', () => {
  test('keeps the fields with an error, in the form\'s order', () => {
    expect(fieldsInError([
      { id: 'a', label: 'A', message: null },
      { id: 'b', label: 'B', message: 'Enter B' },
      { id: 'c', label: 'C', message: undefined },
      { id: 'd', label: 'D', message: '' },
      { id: 'e', label: 'E', message: 'Enter E' },
    ])).toEqual([{ id: 'b', label: 'B', message: 'Enter B' }, { id: 'e', label: 'E', message: 'Enter E' }])
    expect(fieldsInError([])).toEqual([])
  })
})

async function closeBrowser(browser: Browser, ms = 15_000): Promise<void> {
  await Promise.race([browser.close().catch(() => {}), Bun.sleep(ms)])
}

async function chromiumProblem(): Promise<string | null> {
  if (process.platform === 'win32' && typeof Bun !== 'undefined') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    const probe = await chromium.launch()
    await closeBrowser(probe)
    return null
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const launchProblem = await chromiumProblem()
if (launchProblem) console.warn(`[error-summary.browser.test] skipped: ${NO_CHROMIUM} (${launchProblem})`)

describe.skipIf(launchProblem !== null)('the error summary in a browser', () => {
  let outDir = ''
  let server: ReturnType<typeof Bun.serve> | null = null
  let origin = ''
  let browser: Browser | null = null
  const requests: string[] = []

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'web-forms-'))
    const child = Bun.spawn([process.execPath, 'run', BUILD_FIXTURE, FIXTURE, outDir], { stdout: 'pipe', stderr: 'pipe' })
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
    if (code !== 0) throw new Error(`Bun.build failed:\n${stderr}`)
    const root = resolve(outDir)
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const { pathname } = new URL(request.url)
        if (pathname.endsWith('.js')) {
          const path = resolve(root, `.${decodeURIComponent(pathname)}`)
          if (!path.startsWith(root + sep)) return new Response('Forbidden', { status: 403 })
          const file = Bun.file(path)
          return (await file.exists()) ? new Response(file, { headers: { 'content-type': 'text/javascript' } }) : new Response('Not found', { status: 404 })
        }
        if (pathname.startsWith('/api/')) {
          requests.push(`${request.method} ${pathname}`)
          return Response.json({ error: { code: 'not_found', message: 'Not found' } }, { status: 404 })
        }
        return new Response(PAGE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } })
      },
    })
    origin = `http://127.0.0.1:${server.port}`
    const { chromium } = await import('@playwright/test')
    browser = await chromium.launch()
  }, 120_000)

  afterAll(async () => {
    if (browser) await closeBrowser(browser)
    server?.stop(true)
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  }, 30_000)

  const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.id ?? null)
  const summary = (page: Page) => page.locator('[data-error-summary]')

  test('new organisation: Create with both fields empty shows the summary, focuses Name, and each link focuses its field', async () => {
    const page = await browser!.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    try {
      await page.goto(`${origin}/orgs/new#keep`)
      await page.getByRole('button', { name: words['web.orgs.create.submit'] }).waitFor({ timeout: 30_000 })
      expect(await summary(page).count()).toBe(0)

      await page.getByRole('button', { name: words['web.orgs.create.submit'] }).click()
      const alert = page.getByRole('alert')
      await alert.waitFor()
      expect(await alert.getAttribute('data-error-summary')).toBe('')
      expect(await alert.locator('p').first().textContent()).toBe(words['web.forms.errorSummary_other']!.replace('{{count}}', '2'))
      const links = alert.getByRole('link')
      expect(await links.allTextContents()).toEqual([
        item(words['web.orgs.create.name']!, words['web.orgs.create.nameRequired']!),
        item(words['web.orgs.create.slug']!, words['web.orgs.create.slugRequired']!),
      ])
      expect(await focusedId(page)).toBe('org-name')

      // Each field says it is invalid and reads its error
      for (const id of ['org-name', 'org-slug']) {
        const field = page.locator(`#${id}`)
        expect(await field.getAttribute('aria-invalid')).toBe('true')
        expect((await field.getAttribute('aria-describedby'))?.split(' ')).toContain(`${id}-error`)
      }

      // A link moves focus to its field and keeps the address
      await links.nth(1).click()
      expect(await focusedId(page)).toBe('org-slug')
      expect(new URL(page.url()).hash).toBe('#keep')
      await links.nth(0).focus()
      await page.keyboard.press('Enter')
      expect(await focusedId(page)).toBe('org-name')

      // A name fills the URL name: no field in error, no summary
      await page.locator('#org-name').fill('Acme Testing')
      await summary(page).waitFor({ state: 'detached' })
      expect(await page.locator('#org-slug').inputValue()).toBe('acme-testing')
      expect(await page.locator('[aria-invalid="true"]').count()).toBe(0)
      // It asked only whether the company leaves its people this: who is signed in, the app around this page knows already; nothing was sent
      expect(requests).toEqual(['GET /api/v1/me/company'])
      expect(pageErrors).toEqual([])
    } finally {
      await page.close()
    }
  }, 60_000)

  test('one field fixed of two: the summary keeps the other, in the singular', async () => {
    const page = await browser!.newPage()
    try {
      await page.goto(`${origin}/orgs/new`)
      await page.getByRole('button', { name: words['web.orgs.create.submit'] }).click()
      await summary(page).waitFor()
      await page.locator('#org-slug').fill('acme-testing')
      await page.waitForFunction(() => document.querySelectorAll('[data-error-summary] li').length === 1)
      expect(await summary(page).locator('p').first().textContent()).toBe(words['web.forms.errorSummary_one'])
      expect(await summary(page).getByRole('link').textContent()).toBe(item(words['web.orgs.create.name']!, words['web.orgs.create.nameRequired']!))
    } finally {
      await page.close()
    }
  }, 60_000)

  test('errors that show from the next render: the first field in error takes the focus once it shows', async () => {
    const page = await browser!.newPage()
    try {
      await page.goto(`${origin}/touched`)
      const save = page.getByRole('button', { name: 'Save' })
      await save.waitFor({ timeout: 30_000 })
      await page.locator('#city').fill('')
      await save.click()
      await summary(page).waitFor()
      expect(await summary(page).getAttribute('role')).toBe('alert')
      expect(await summary(page).getByRole('link').allTextContents()).toEqual([item('City', 'Enter a city'), item('Code', 'Enter a code')])
      expect(await focusedId(page)).toBe('city')

      // Fixed: the summary goes; a later error while typing brings it back only after another submit
      await page.locator('#city').fill('Pune')
      await page.locator('#code').fill('411001')
      await summary(page).waitFor({ state: 'detached' })
      await page.locator('#code').fill('')
      expect(await page.locator('#code').getAttribute('aria-invalid')).toBe('true')
      expect(await summary(page).count()).toBe(0)
      await save.click()
      await summary(page).waitFor()
      expect(await focusedId(page)).toBe('code')
    } finally {
      await page.close()
    }
  }, 60_000)

  test('the words under the field are seen as well where the browser scrolls to the field alone, as Safari does', async () => {
    const page = await browser!.newPage({ viewport: { width: 600, height: 300 } })
    try {
      await page.goto(`${origin}/touched`)
      await page.getByRole('button', { name: 'Save' }).waitFor({ timeout: 30_000 })
      await page.addStyleTag({ content: '#code { margin-top: 1500px } form { padding-bottom: 1500px }' })
      await page.evaluate(() => {
        const focus = HTMLElement.prototype.focus
        HTMLElement.prototype.focus = function () {
          focus.call(this, { preventScroll: true })
          this.scrollIntoView({ block: 'end' })
        }
      })
      await page.locator('#city').press('Enter')
      await summary(page).waitFor()
      const seen = () => {
        const at = document.getElementById('code-error')!.getBoundingClientRect()
        return document.activeElement?.id === 'code' && at.top >= 0 && at.bottom <= window.innerHeight
      }
      await page.waitForFunction(seen, undefined, { timeout: 10_000 }).catch(() => undefined)
      expect(await page.evaluate(seen)).toBe(true)
    } finally {
      await page.close()
    }
  }, 60_000)

  test('an error typed back right after the last one was fixed does not bring the summary back', async () => {
    const page = await browser!.newPage()
    try {
      await page.goto(`${origin}/touched`)
      const save = page.getByRole('button', { name: 'Save' })
      await save.waitFor({ timeout: 30_000 })
      await save.click()
      await summary(page).waitFor()

      // Fixed and emptied again before the summary's reset after that render could land: a busy macOS runner typed
      // that fast, and the summary came back without a submit
      const shownAfter = await page.evaluate(async () => {
        const code = document.getElementById('code') as HTMLInputElement
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        const type = (value: string) => {
          setValue.call(code, value)
          code.dispatchEvent(new Event('input', { bubbles: true }))
        }
        const rendered = () => new Promise(resolve => queueMicrotask(() => resolve(undefined)))
        type('411001')
        await rendered()
        const goneWhenFixed = document.querySelector('[data-error-summary]') === null
        type('')
        await rendered()
        return { goneWhenFixed, back: document.querySelector('[data-error-summary]') !== null }
      })
      expect(shownAfter).toEqual({ goneWhenFixed: true, back: false })
      expect(await page.locator('#code').getAttribute('aria-invalid')).toBe('true')
      expect(await summary(page).count()).toBe(0)
    } finally {
      await page.close()
    }
  }, 60_000)
})
