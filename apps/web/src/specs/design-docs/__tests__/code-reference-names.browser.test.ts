/** DGN-3: a reference to code in an editor, in Chromium: what is seen, what the caret and the keys do, and that the document keeps all of it. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { ReferencePage } from './fixtures/code-reference-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/code-reference-entry.ts'))
const WRITTEN = '#[[file:acme/shop//services/orders/src/cancel-order.ts#L7-L14]]'

describe.skipIf(fixture.isMissing)('a reference to code in the text', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const open = (work: (page: Page) => Promise<void>, width = 900) => fixture.open(async (page) => {
    await page.addStyleTag({ content: readFileSync(join(import.meta.dir, '../../editor/editor.css'), 'utf8') })
    await page.waitForFunction(() => typeof (window as unknown as ReferencePage).stored === 'function')
    await work(page)
  }, { viewport: { width, height: 600 } })
  const stored = (page: Page) => page.evaluate(() => (window as unknown as ReferencePage).stored())
  /** The words that somebody sees. The signs of the style sheet are not among them. */
  const seen = (page: Page, n = 0) => page.locator('p').nth(n).evaluate((p) => {
    const words = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    let out = ''
    while (words.nextNode()) if (getComputedStyle(words.currentNode.parentElement!).fontSize !== '0px') out += words.currentNode.textContent
    return out.replace(/\s+/g, ' ')
  })
  const caretBefore = async (page: Page, words: string) => {
    await page.locator('p').first().click({ position: { x: 3, y: 5 } })
    // for 20 ms after a click the editor puts the caret back to where that was: on a fast computer "Home" came before
    await page.waitForTimeout(100)
    await page.keyboard.press('Home')
    for (let i = 0; i < words.length; i++) await page.keyboard.press('ArrowRight')
  }

  /** The editor hears of a new place of the caret a moment later. */
  const until = async (read: () => Promise<string>, wanted: string) => {
    let now = await read()
    for (let n = 0; n < 40 && now !== wanted; n++) {
      await Bun.sleep(25)
      now = await read()
    }
    expect(now).toBe(wanted)
  }
  /** From the end of the first line to the place behind its reference. */
  const toItsEnd = async (page: Page) => {
    for (let i = 0; i < ', and it is kept.'.length; i++) await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(100)
  }

  test('its file and its lines are seen, two files of one name with their folders, and the title has all of it', async () => {
    await open(async (page) => {
      expect(await seen(page)).toBe('Refused cancel-order.ts714, and it is kept.')
      expect(await seen(page, 1)).toBe('The desk desk/src/main.ts1 and the shop shop-web/src/main.ts.')
      const signs = await page.locator('p').first().locator('.spec-code-ref-line').evaluateAll((all) => all.map((e) => getComputedStyle(e, '::before').content))
      expect(signs).toEqual(['":"', '"-"'])
      expect(await page.locator('.spec-code-ref-name').first().getAttribute('title')).toBe('acme/shop: services/orders/src/cancel-order.ts:7-14')
    })
  }, 60_000)

  test('a caret inside shows it as it is written, a caret elsewhere does not; reading only never does', async () => {
    await open(async (page) => {
      await page.locator('.spec-code-ref-name').first().click()
      await until(() => seen(page), `Refused ${WRITTEN}, and it is kept.`)
      expect(await seen(page, 1)).not.toContain('#[[')
      await page.keyboard.press('End')
      await until(() => seen(page), 'Refused cancel-order.ts714, and it is kept.')
      await page.evaluate(() => (window as unknown as ReferencePage).edit(false))
      await page.locator('.spec-code-ref-name').first().click()
      expect(await seen(page)).toBe('Refused cancel-order.ts714, and it is kept.')
      // nobody gave this page a list of its links
      expect(await page.evaluate(() => (window as unknown as ReferencePage).said)).toEqual(['specs.editor.link.unread'])
    })
  }, 60_000)

  test('with the keys: beside it nothing of it opens, one step more is in it, and a line that is changed there', async () => {
    await open(async (page) => {
      await caretBefore(page, 'Refused ')
      await page.keyboard.type('(')
      expect(await stored(page)).toContain(`Refused (${WRITTEN}, and`)
      await until(() => seen(page), 'Refused (cancel-order.ts714, and it is kept.')
      await page.keyboard.press('ArrowRight')
      await until(() => seen(page), `Refused (${WRITTEN}, and it is kept.`)
      await page.keyboard.press('End')
      await until(() => seen(page), 'Refused (cancel-order.ts714, and it is kept.')
      await toItsEnd(page)
      await page.keyboard.type(')')
      expect(await stored(page)).toContain(`Refused (${WRITTEN}), and it is kept.`)
      // over the bracket that was typed, then into it: behind the first of its two brackets, and on to its last line
      await page.keyboard.press('ArrowLeft')
      await page.waitForTimeout(100)
      expect(await seen(page)).toBe('Refused (cancel-order.ts714), and it is kept.')
      await page.keyboard.press('ArrowLeft')
      await until(() => seen(page), `Refused (${WRITTEN}), and it is kept.`)
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Backspace')
      await page.keyboard.type('6')
      expect(await stored(page)).toContain('cancel-order.ts#L7-L16]]), and it is kept.')
      await page.keyboard.press('End')
      await until(() => seen(page), 'Refused (cancel-order.ts716), and it is kept.')
    })
  }, 60_000)

  test('letters that are put together, as a phone and a Japanese keyboard write them, stand beside it too', async () => {
    await open(async (page) => {
      const keyboard = await page.context().newCDPSession(page)
      const compose = async (...steps: string[]) => {
        for (const text of steps) await keyboard.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
        await keyboard.send('Input.insertText', { text: steps.at(-1)! })
        await page.waitForTimeout(100)
      }
      await page.locator('p').first().click({ position: { x: 3, y: 5 } })
      await page.keyboard.press('End')
      await toItsEnd(page)
      await compose('に', 'にほ', '日本')
      expect(await stored(page)).toContain(`Refused ${WRITTEN}日本, and it is kept.`)
      await until(() => seen(page), 'Refused cancel-order.ts714日本, and it is kept.')
      // a line that begins with one
      await caretBefore(page, '')
      for (let i = 0; i < 'Refused '.length; i++) await page.keyboard.press('Delete')
      await until(() => seen(page), 'cancel-order.ts714日本, and it is kept.')
      await compose('H', 'He')
      await page.keyboard.type('y ')
      expect(await stored(page)).toMatch(/^Hey #\[\[file:acme\/shop/)
    })
  }, 60_000)

  test('Backspace behind it and Delete before it take one sign, and what is deleted beside it takes nothing of it', async () => {
    await open(async (page) => {
      await page.locator('p').first().click({ position: { x: 3, y: 5 } })
      await page.keyboard.press('End')
      await toItsEnd(page)
      await page.keyboard.press('Backspace')
      expect(await stored(page)).toContain('#[[file:acme/shop//services/orders/src/cancel-order.ts#L7-L14], and it is kept.')
      expect(await seen(page)).toContain('#[[file:acme/shop//')
      await page.keyboard.type(']')
      expect(await seen(page)).toBe('Refused cancel-order.ts714, and it is kept.')
      await caretBefore(page, 'Refused ')
      await page.keyboard.press('Delete')
      expect(await stored(page)).toContain('Refused [[file:acme/shop//')
      await page.keyboard.type('#')
      for (let i = 0; i < 'Refused #'.length; i++) await page.keyboard.press('ArrowLeft')
      for (let i = 0; i < 'Refused '.length; i++) await page.keyboard.press('Delete')
      expect(await stored(page)).toMatch(/^#\[\[file:acme\/shop\/\/services\/orders\/src\/cancel-order\.ts#L7-L14\]\], and it is kept\./)
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
      await page.keyboard.press('Backspace')
      expect(await stored(page)).toEndWith('the shop #[[file:acme/shop//apps/shop-web/src/main.ts]]\n')
    })
  }, 60_000)

  test('what is copied is the whole reference, and at 320 pixels nothing goes over the edge', async () => {
    await open(async (page) => {
      await page.locator('p').first().click({ position: { x: 3, y: 5 } })
      await page.keyboard.press('ControlOrMeta+a')
      const copied = await page.evaluate(() => {
        const data = new DataTransfer()
        document.querySelector('.ProseMirror')!.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
        return data.getData('text/plain')
      })
      expect(copied).toContain(`Refused ${WRITTEN}, and it is kept.`)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }, 320)
  }, 60_000)
})
