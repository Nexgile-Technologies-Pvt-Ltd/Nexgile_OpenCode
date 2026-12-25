/**
 * After a form was saved, the button that opened it has the focus again, also on a busy machine, in Chromium: React draws
 * what an answer changed in a task of its own, and there the next frame comes before it. The button is not there in that
 * frame, so a focus that is moved in it is lost, and the keyboard starts again at the top of the page.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const FIXTURE = join(import.meta.dir, 'fixtures/focus-after-save-entry.tsx')
const BUILD_FIXTURE = join(import.meta.dir, '../../shell/__tests__/fixtures/build-fixture.ts')
const PAGE_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Focus</title></head><body><div id="root"></div><script type="module" src="/focus-after-save-entry.js"></script></body></html>'
/** The tasks in which React draws come late, as on a busy machine; frames and answers do not. */
const BUSY = `const post = MessagePort.prototype.postMessage
MessagePort.prototype.postMessage = function (...args) { setTimeout(() => post.apply(this, args), 120) }`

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
if (typeof browser === 'string') console.warn(`[focus-after-save.browser.test] skipped: Chromium is not installed (${browser})`)

describe.skipIf(typeof browser === 'string')('the focus after a form was saved', () => {
  let outDir = ''
  let server: ReturnType<typeof Bun.serve> | null = null

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'web-focus-after-save-'))
    const child = Bun.spawn([process.execPath, 'run', BUILD_FIXTURE, FIXTURE, outDir], { stdout: 'pipe', stderr: 'pipe' })
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
    if (code !== 0) throw new Error(`Bun.build failed:\n${stderr}`)
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const name = new URL(request.url).pathname.slice(1)
        if (!/^[\w.-]+\.js$/.test(name)) return new Response(PAGE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        return new Response(Bun.file(join(outDir, name)), { headers: { 'content-type': 'text/javascript' } })
      },
    })
  }, 120_000)

  afterAll(async () => {
    server?.stop(true)
    if (outDir) rmSync(outDir, { recursive: true, force: true })
    if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
  }, 30_000)

  const onPage = async (work: (page: Page) => Promise<void>): Promise<void> => {
    const page = await (browser as Browser).newPage()
    try {
      await page.addInitScript(BUSY)
      await page.goto(`http://127.0.0.1:${server!.port}/`)
      await work(page)
    } finally {
      await page.close()
    }
  }
  const hasFocus = (page: Page, selector: string) => page.waitForFunction((wanted) => document.activeElement?.matches(wanted) === true, selector, { timeout: 5_000 })

  test('is on "Link a criterion to a rule" once the rule is linked', async () => {
    await onPage(async (page) => {
      await page.locator('[data-rule-link-open]').press('Enter')
      await page.locator('[data-rule-field="rule"]').selectOption({ index: 1 })
      await page.locator('[data-rule-save]').press('Enter')
      await page.locator('[data-spec-rule-change]').waitFor()
      await hasFocus(page, '[data-rule-link-open]')
    })
  }, 60_000)

  test('is on "Replace" once the value of a test account is replaced', async () => {
    await onPage(async (page) => {
      await page.locator('[data-test-account-replace="buyer.password"]').press('Enter')
      await page.locator('[data-test-account-secret="buyer.password"] [data-test-account-field="value"]').fill('made up')
      await page.keyboard.press('Enter')
      await hasFocus(page, '[data-test-account-replace="buyer.password"]')
    })
  }, 60_000)
})
