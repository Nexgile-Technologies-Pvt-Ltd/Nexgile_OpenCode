/** In Chromium: the second click of a double click presses nothing that came to that place after the first (`@nexgile/ui/second-click`). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/second-click-entry.tsx'))

/** Where the first button of this part stands. Clicks go to the place, as a hand does, and not to the button. */
async function place(page: Page, part: string): Promise<{ x: number; y: number }> {
  const box = (await page.locator(`#${part} button`).first().boundingBox())!
  return { x: box.x + 20, y: box.y + 20 }
}
/** `count` clicks at one place, with the time between them that the page needs to draw what the last one did. */
async function clicks(page: Page, at: { x: number; y: number }, counts: number[]): Promise<void> {
  await page.mouse.move(at.x, at.y)
  for (const clickCount of counts) {
    await page.mouse.down({ clickCount })
    await page.mouse.up({ clickCount })
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  }
}

describe.skipIf(fixture.isMissing)('the second click of a double click', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  /** What was pressed, by its name. */
  async function after(part: string, counts: number[], more?: (page: Page) => Promise<void>): Promise<string[]> {
    let pressed: string[] = []
    await fixture.open(async (page) => {
      await page.locator('#undo button').first().waitFor()
      await clicks(page, await place(page, part), counts)
      await more?.(page)
      pressed = await page.evaluate(() => (window as unknown as { heard: string[] }).heard)
    })
    return pressed
  }

  test('Undo goes and the next button moves up: it is not pressed, also not by a third click', async () => {
    expect(await after('undo', [1, 2, 3])).toEqual(['Undo'])
  }, 60_000)

  test('Accept of the next suggestion moves up: it has the same name, and is not pressed', async () => {
    expect(await after('accept', [1, 2, 3])).toEqual(['first'])
    expect(await after('accept', [1, 1])).toEqual(['first', 'second'])
  }, 60_000)

  test('a click of its own presses what stands there now, and so does the keyboard', async () => {
    expect(await after('undo', [1, 1])).toEqual(['Undo', 'New item'])
    expect(await after('undo', [1, 2], async (page) => {
      await page.locator('#undo button').focus()
      await page.keyboard.press('Enter')
    })).toEqual(['Undo', 'New item'])
  }, 60_000)

  test('a row that came to that place is not opened and its words are not marked; a click of its own opens it', async () => {
    const marked = async (page: Page) => expect(await page.evaluate(() => getSelection()!.toString())).toBe('')
    expect(await after('row', [1, 2, 3], marked)).toEqual(['Close'])
    expect(await after('row', [1, 1])).toEqual(['Close', 'a row'])
  }, 60_000)

  test('a page to write on that came to that place has the caret', async () => {
    await after('page', [1, 2], async (page) => {
      await page.keyboard.type('Basket')
      expect(await page.locator('#page [contenteditable]').textContent()).toBe('Basket')
    })
  }, 60_000)

  test('the question that opens over the button is not answered, also when its button has the same name', async () => {
    expect(await after('delete', [1, 2])).toEqual(['Delete'])
    expect(await after('delete', [1, 1])).toEqual(['Delete', 'Delete', 'deleted'])
  }, 60_000)

  test('the same button, and one of the same name that took its place, are pressed as often as somebody clicks', async () => {
    expect(await after('count', [1, 2, 3])).toEqual(['More', 'More', 'More'])
    expect(await after('next', [1, 2, 3])).toEqual(['Next', 'Next', 'Next'])
  }, 60_000)

  test('a field that took the place of the button has the caret, and a double click still marks a word', async () => {
    await after('field', [1, 2], async (page) => {
      await page.keyboard.type('Basket')
      expect(await page.locator('#field input').inputValue()).toBe('Basket')
      const words = (await page.locator('#words').boundingBox())!
      await clicks(page, { x: words.x + 10, y: words.y + words.height / 2 }, [1, 2])
      expect(await page.evaluate(() => getSelection()!.toString().trim())).toBe('Two')
    })
  }, 60_000)

  test('the same button with other words on it is another one; a name for screen readers alone may change', async () => {
    expect(await after('note', [1, 2, 3])).toEqual(['Close the note'])
    expect(await after('note', [1, 1])).toEqual(['Close the note', 'Open it again'])
    expect(await after('arrow', [1, 2, 3])).toEqual(['↶', '↶', '↶'])
  }, 60_000)

  test('Enter that is held down does not go on with what the button became, nor with what has the focus by then', async () => {
    const held = (part: string, more?: (page: Page) => Promise<void>) => after(part, [], async (page) => {
      await page.locator(`#${part} button`).first().focus()
      for (let at = 0; at < 4; at++) {
        await page.keyboard.down('Enter')
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      }
      await page.keyboard.up('Enter')
      await more?.(page)
    })
    expect(await held('note')).toEqual(['Close the note'])
    expect(await held('note', (page) => page.keyboard.press('Enter'))).toEqual(['Close the note', 'Open it again'])
    expect(await held('delete')).toEqual(['Delete'])
    expect((await held('count')).length).toBeGreaterThan(1)
  }, 60_000)
})
