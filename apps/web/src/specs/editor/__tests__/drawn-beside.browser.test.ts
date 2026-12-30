/**
 * What React draws beside the text does not read the text (`unreadByReact`, extensions.ts): in a document of 200 KB that took 5 ms for
 * everything that is drawn while the caret is in it, with each key and each move of somebody's caret.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { DrawnBesidePage } from './fixtures/drawn-beside-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/drawn-beside-entry.tsx'))
type Shown = { page: DrawnBesidePage }

describe.skipIf(fixture.isMissing)('something is drawn while the caret is in the text', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('nothing of the text is read for it, and the caret stays', async () => {
    await fixture.open(async (page) => {
      await page.waitForFunction(() => 'page' in window)
      expect(await page.evaluate(() => (window as unknown as Shown).page.draw())).toBe(0)
      expect(await page.evaluate(() => (window as unknown as Shown).page.field())).toEqual({ attribute: 'true', isEditable: true, hasFocus: true, offset: 5 })
      await page.keyboard.type('X')
      expect(await page.evaluate(() => (window as unknown as Shown).page.draw())).toBe(0)
      // React reads all of a field that it was not told about: should it no longer do that one day, `unreadByReact` can go
      expect(await page.evaluate(() => (window as unknown as Shown).page.drawBesideAnother())).toBeGreaterThan(50)
    })
  }, 60_000)

  test('a text that cannot be written in says so, and can be written in again', async () => {
    await fixture.open(async (page) => {
      await page.waitForFunction(() => 'page' in window)
      expect(await page.evaluate(() => (window as unknown as Shown).page.setEditable(false))).toEqual({ attribute: 'false', property: 'false' })
      expect(await page.evaluate(() => (window as unknown as Shown).page.setEditable(true))).toEqual({ attribute: 'true', property: 'inherit' })
      expect(await page.evaluate(() => (window as unknown as Shown).page.draw())).toBe(0)
    })
  }, 60_000)
})
