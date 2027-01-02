/**
 * A refusal at the end of a dialog that scrolls comes into view (components/notices-in-view.ts), in Chromium: found with
 * "Add an oddity", where "The project already has an entry like this" stood below the fold and the press seemed to do nothing.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const HELPER = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '../components/notices-in-view.ts'), 'utf8')).replace(/^export /gm, '')

const PAGE = `<!doctype html><html><body><dialog><form onsubmit="event.preventDefault(); window.answer()">
  <div id="body" style="height: 200px; overflow-y: auto"><input id="title"><div style="height: 900px"></div><input id="place"><div id="end"></div></div>
  <button id="add">Add</button></form></dialog><script>${HELPER}
  document.querySelector('dialog').showModal()
  window.answer = () => {}
  window.say = () => document.getElementById('end').insertAdjacentHTML('beforeend', '<div><p role="alert">The project already has an entry like this: OP-2.</p></div>')
  window.stop = keepNoticesInView(document.getElementById('body'))
</script></body></html>`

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
if (typeof browser === 'string') console.warn(`[notices-in-view.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

/** What has to come is waited for as long as a busy computer needs; that nothing comes is clear after a moment. */
const settled = (page: Page, isThere: string, isExpected: boolean) => page.waitForFunction(isThere, undefined, { timeout: isExpected ? 10_000 : 200 }).catch(() => undefined)

describe.skipIf(typeof browser === 'string')('a refusal at the end of a long dialog', () => {
  const SEEN = `(() => {
    const notice = document.querySelector('[role="alert"]')?.getBoundingClientRect()
    const body = document.getElementById('body').getBoundingClientRect()
    return notice === undefined ? null : notice.top >= body.top && notice.bottom <= body.bottom
  })()`
  /** Whether the notice can be seen after `work`. */
  async function seenAfter(work: (page: Page) => Promise<unknown>, isExpected = true): Promise<unknown> {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      await work(page)
      await settled(page, `${SEEN} !== null`, true)
      await settled(page, SEEN, isExpected)
      return await page.evaluate(SEEN)
    } finally {
      await page.close()
    }
  }
  const answers = (page: Page, code: string) => page.evaluate(`window.answer = () => setTimeout(() => { ${code} }, 50)`)

  test('is seen after the button was pressed, and after Enter in a field', async () => {
    expect(await seenAfter(async (page) => (await answers(page, 'window.say()'), page.click('#add')))).toBe(true)
    expect(await seenAfter(async (page) => (await answers(page, 'window.say()'), page.press('#title', 'Enter')))).toBe(true)
  }, 60_000)

  test('leaves the field alone that is wrong and has the focus', async () => {
    const wrong = `window.say(); const field = document.getElementById('title'); field.setAttribute('aria-invalid', 'true'); requestAnimationFrame(() => field.focus())`
    expect(await seenAfter(async (page) => (await answers(page, wrong), page.click('#add')), false)).toBe(false)
  }, 60_000)

  test('a field at the end that the press found wrong gets the focus, with its words in view; one that is seen keeps still', async () => {
    const after = async (id: string, then?: (page: Page) => Promise<unknown>, atOnce = '') => {
      const page = await (browser as Browser).newPage()
      try {
        await page.setContent(PAGE)
        await answers(page, `const field = document.getElementById('${id}'); field.setAttribute('aria-describedby', 'hint words'); field.insertAdjacentHTML('afterend', '<p id="words" style="margin-top: 60px">Say why it has to stay.</p>'); field.setAttribute('aria-invalid', 'true'); ${atOnce}`)
        await page.click('#add')
        await then?.(page)
        await settled(page, `document.getElementById('words') !== null`, true)
        await settled(page, `document.activeElement.id === 'place' && document.getElementById('body').scrollTop > 0`, id === 'place' && !then && !atOnce)
        return await page.evaluate(() => {
          const words = document.getElementById('words')!.getBoundingClientRect()
          const body = document.getElementById('body')!
          return { focus: document.activeElement!.id, seen: words.bottom <= body.getBoundingClientRect().bottom, scrolled: body.scrollTop > 0 }
        })
      } finally {
        await page.close()
      }
    }
    expect(await after('place')).toEqual({ focus: 'place', seen: true, scrolled: true })
    expect(await after('title')).toEqual({ focus: 'add', seen: true, scrolled: false })
    // somebody went on to another field: the one they left does not take the focus back
    expect(await after('place', (page) => page.focus('#title'))).toMatchObject({ focus: 'title', scrolled: false })
    // also when they went on before the page was drawn again: their words would land in the field that was wrong
    expect(await after('place', undefined, "Promise.resolve().then(() => document.getElementById('title').focus())")).toMatchObject({ focus: 'title', scrolled: false })
  }, 60_000)

  test('a field that the form itself leads to shows its words as well where the browser scrolls to the field alone, as Safari does', async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      await page.evaluate(() => {
        const focus = HTMLElement.prototype.focus
        HTMLElement.prototype.focus = function () {
          focus.call(this, { preventScroll: true })
          this.scrollIntoView({ block: 'end' })
        }
      })
      await answers(page, `const field = document.getElementById('place'); field.setAttribute('aria-describedby', 'hint words'); field.insertAdjacentHTML('afterend', '<p id="words">Write an amount.</p>'); field.setAttribute('aria-invalid', 'true'); field.focus()`)
      await page.click('#add')
      const seen = `document.activeElement.id === 'place' && document.getElementById('words').getBoundingClientRect().bottom <= document.getElementById('body').getBoundingClientRect().bottom`
      await page.waitForFunction(`document.getElementById('words') !== null`)
      await settled(page, seen, true)
      expect(await page.evaluate<boolean>(seen)).toBe(true)
    } finally {
      await page.close()
    }
  }, 60_000)

  test('does not move what somebody types in, nor a dialog that is closed', async () => {
    expect(await seenAfter(async (page) => (await page.click('#add'), await page.fill('#title', 'Coupon'), page.evaluate(`window.say()`)), false)).toBe(false)
    expect(await seenAfter(async (page) => (await page.evaluate(`window.stop()`), await answers(page, 'window.say()'), page.click('#add')), false)).toBe(false)
  }, 60_000)
})
