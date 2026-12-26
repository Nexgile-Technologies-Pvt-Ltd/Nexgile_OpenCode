/**
 * A card lands in the column where it is let go, in Chromium on a busy machine: the pointer is faster there than the
 * drawing, and a drag that ends with what was drawn last puts the card into a column that it only passed, or nowhere.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/board-drop-entry.tsx'))

describe.skipIf(fixture.isMissing)('a card that is let go on a busy machine', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const middle = async (page: Page, selector: string) => {
    const box = (await page.locator(selector).boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  /** `pause`: how long the card is held on its way, so that the page has drawn a part of it. */
  async function drag(page: Page, to: { x: number; y: number }, pause = 0): Promise<void> {
    const from = await middle(page, '[data-card]')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 10, from.y + 10, { steps: 2 })
    if (pause > 0) await page.waitForTimeout(pause)
    await page.mouse.move(to.x, to.y, { steps: 6 })
    await page.mouse.up()
  }
  const drops = async (page: Page, wanted: string) => {
    await page.waitForFunction((all) => document.querySelector('[data-drops]')?.getAttribute('data-drops') === all, wanted, { timeout: 5_000 }).catch(() => undefined)
    expect(await page.locator('[data-drops]').getAttribute('data-drops')).toBe(wanted)
    expect(await page.locator('[data-dragged]').getAttribute('data-dragged')).toBe('false')
  }

  test('lands there, not in a column that it passed, and also when nothing of the drag was drawn yet', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-card]').waitFor()
      await drag(page, await middle(page, '[data-column="d"]'), 400)
      await drops(page, 'd')
      await page.locator('[data-column="d"] [data-card]').waitFor()
      await drag(page, await middle(page, '[data-column="b"]'))
      await drops(page, 'd b')
      await page.locator('[data-column="b"] [data-card]').waitFor()
    })
  }, 60_000)

  test('beside the columns it stays where it was; Escape and a press without a move are no drop', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-card]').waitFor()
      await drag(page, { x: 300, y: 500 }, 400)
      await drops(page, 'nowhere')
      const from = await middle(page, '[data-card]')
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(from.x + 200, from.y, { steps: 4 })
      await page.waitForTimeout(400)
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await drops(page, 'nowhere canceled')
      await page.locator('[data-card]').click()
      await page.waitForTimeout(300)
      await drops(page, 'nowhere canceled')
    })
  }, 60_000)
})
