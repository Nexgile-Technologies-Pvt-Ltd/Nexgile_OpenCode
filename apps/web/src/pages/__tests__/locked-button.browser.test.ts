/**
 * A button that is locked while it has the focus (page-parts.tsx, #1703), in Chromium, with the real components (fixtures/buttons-entry.tsx).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const FIXTURE = join(import.meta.dir, 'fixtures/buttons-entry.tsx')
const BUILD_FIXTURE = join(import.meta.dir, '../../shell/__tests__/fixtures/build-fixture.ts')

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
if (typeof browser === 'string') console.warn(`[locked-button.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('a button that is locked while it has the focus', () => {
  let outDir = ''
  let script = ''

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'web-buttons-'))
    const child = Bun.spawn([process.execPath, 'run', BUILD_FIXTURE, FIXTURE, outDir], { stdout: 'pipe', stderr: 'pipe' })
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
    if (code !== 0) throw new Error(`Bun.build failed:\n${stderr}`)
    script = await Bun.file(join(outDir, 'buttons-entry.js')).text()
  }, 120_000)
  afterAll(() => rmSync(outDir, { recursive: true, force: true }))

  async function inPage(check: (page: Page) => Promise<void>): Promise<void> {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent('<!doctype html><html lang="en"><body><div id="root"></div></body></html>')
      await page.addScriptTag({ content: script, type: 'module' })
      await page.locator('#send').waitFor()
      await check(page)
    } finally {
      await page.close()
    }
  }
  /** The browser looks who has the focus when it draws the page. */
  const drawn = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  const focus = (page: Page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)
  const seen = (page: Page) => page.evaluate('seen.splice(0)')
  const looks = (page: Page, id: string) => page.locator(`#${id}`).evaluate((it: HTMLButtonElement) => ({ disabled: it.disabled, said: it.getAttribute('aria-disabled'), isDim: getComputedStyle(it).opacity !== '1' || it.classList.contains('opacity-50') }))

  test('"Send" keeps the focus while it waits and when the field is empty after it, and sends nothing more', async () => {
    await inPage(async (page) => {
      await page.locator('#send').press('Enter')
      await drawn(page)
      expect(await seen(page)).toEqual(['main', 'sent'])
      expect([await focus(page), await looks(page, 'send')]).toEqual(['send', { disabled: false, said: 'true', isDim: true }])
      await page.evaluate('answer()')
      await drawn(page)
      expect([await focus(page), await looks(page, 'send')]).toEqual(['send', { disabled: false, said: 'true', isDim: true }])
      await page.keyboard.press('Enter')
      await page.keyboard.press('Space')
      await page.locator('#send').click({ force: true })
      expect(await seen(page)).toEqual([])
      // new words, with the focus in the field: an ordinary button again
      await page.locator('#words').pressSequentially('A')
      expect(await looks(page, 'send')).toEqual({ disabled: false, said: null, isDim: false })
      await page.locator('#words').fill('')
      expect(await looks(page, 'send')).toEqual({ disabled: true, said: null, isDim: false })
      await page.locator('#words').press('Enter')
      expect(await seen(page)).toEqual([])
    })
  }, 60_000)

  test('each kind: locked for good once the person goes on, and pressed again when it is free', async () => {
    await inPage(async (page) => {
      for (const id of ['yes', 'no', 'danger']) {
        await page.locator(`#${id}`).focus()
        await page.evaluate(`lock({ ${id}: true })`)
        await drawn(page)
        expect([id, await focus(page), await looks(page, id)]).toEqual([id, id, { disabled: false, said: 'true', isDim: true }])
        await page.keyboard.press('Enter')
        expect(await seen(page)).toEqual([])
        await page.evaluate(`lock({ ${id}: false })`)
        await drawn(page)
        expect(await focus(page)).toBe(id)
        await page.keyboard.press('Enter')
        expect(await seen(page)).toEqual([id, 'main'])
        // locked once more, and the person goes on
        await page.evaluate(`lock({ ${id}: true })`)
        await page.locator('#words').focus()
        expect((await looks(page, id)).disabled).toBe(true)
        expect(await focus(page)).toBe('words')
        await page.evaluate(`lock({ ${id}: false })`)
        await drawn(page)
        expect(await focus(page)).toBe('words')
      }
      // what a page says of a button by itself stays
      expect((await looks(page, 'no')).said).toBe('false')
    })
  }, 60_000)

  test('a button without the focus is locked as before, and one that is locked from the start takes none', async () => {
    await inPage(async (page) => {
      await page.locator('#words').focus()
      await page.evaluate('lock({ yes: true })')
      expect(await looks(page, 'yes')).toEqual({ disabled: true, said: null, isDim: false })
      await page.locator('#yes').evaluate((it: HTMLElement) => it.focus())
      expect(await focus(page)).toBe('words')
    })
  }, 60_000)

  test('for a page that gives the focus to something better it counts as lost, only as long as it is locked', async () => {
    await inPage(async (page) => {
      const isLost = () => page.evaluate('isFocusLost()')
      await page.locator('#yes').focus()
      expect(await isLost()).toBe(false)
      await page.evaluate('lock({ yes: true })')
      expect(await isLost()).toBe(true)
      await page.evaluate('lock({ yes: false })')
      expect(await isLost()).toBe(false)
      // one after the other: the end of the first lock says nothing about the second
      await page.evaluate('lock({ yes: true })')
      await page.locator('#no').focus()
      await page.evaluate('lock({ no: true })')
      await page.evaluate('lock({ yes: false })')
      expect(await isLost()).toBe(true)
      await page.evaluate('take()')
      await drawn(page)
      expect([await focus(page), await isLost()]).toEqual(['BODY', true])
    })
  }, 60_000)

  test('while another window has the keyboard, the button keeps the focus of this one', async () => {
    await inPage(async (page) => {
      await page.locator('#yes').focus()
      await page.evaluate('lock({ yes: true })')
      // What the browser tells then: the window and the button lose the keyboard, and the button is still the one with the focus
      await page.locator('#yes').evaluate((it) => {
        it.dispatchEvent(new FocusEvent('blur'))
        it.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      await drawn(page)
      expect([await focus(page), await looks(page, 'yes')]).toEqual(['yes', { disabled: false, said: 'true', isDim: true }])
    })
  }, 60_000)
})
