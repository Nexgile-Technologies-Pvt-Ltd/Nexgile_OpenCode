/**
 * The arrow keys go past everything that stands between two words of a document: the marker of a comment, the mark of a file, a chip, a number.
 * With nothing in such an element the caret stayed before it for ever, in Chrome and in Firefox, and nobody could choose words across it.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { ArrowKeysPage, MarkOfText } from './fixtures/arrow-keys-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/arrow-keys-entry.ts'))
const LETTERS = 'Before after'.length

describe.skipIf(fixture.isMissing)('the arrow keys in a text with marks', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  type InPage = { page: ArrowKeysPage }

  const marks: Record<MarkOfText, true> = {
    comment: true, 'open comment': true, 'file that was found': true, 'file that opens': true, 'mentioned document': true, 'mark of a rule': true, number: true, 'number that nobody can press': true,
  }
  test.each(Object.keys(marks) as MarkOfText[])('%s: letter by letter to the left and to the right, with Shift too', async (mark) => {
    await fixture.open(async (page) => {
      await page.waitForFunction(() => 'page' in window)
      for (const shift of ['', 'Shift+']) {
        for (const [key, from] of [['ArrowLeft', 'end'], ['ArrowRight', 'start']] as const) {
          await page.reload()
          await page.waitForFunction(() => 'page' in window)
          await page.evaluate(([mark, from]) => (window as unknown as InPage).page.open(mark, from), [mark, from] as const)
          expect(await page.evaluate(() => (window as unknown as InPage).page.drawn())).toHaveLength(1)
          const seen: number[] = []
          for (let press = 0; press < LETTERS; press++) {
            await page.keyboard.press(`${shift}${key}`)
            await page.evaluate(() => new Promise((done) => setTimeout(done, 60)))
            const [anchor, head] = await page.evaluate(() => (window as unknown as InPage).page.selection())
            seen.push(head)
            expect(anchor).toBe(shift === '' ? head : from === 'end' ? LETTERS : 0)
          }
          const inTurn = Array.from({ length: LETTERS }, (_, at) => at + 1)
          expect(seen, `${shift}${key}`).toEqual(from === 'start' ? inTurn : inTurn.map((at) => LETTERS - at))
        }
      }
    }, {})
  }, 60_000)

  test('every mark of the page is in this list', async () => {
    await fixture.open(async (page) => {
      await page.waitForFunction(() => 'page' in window)
      expect(await page.evaluate(() => (window as unknown as InPage).page.marks)).toEqual(Object.keys(marks) as MarkOfText[])
    }, {})
  })
})
