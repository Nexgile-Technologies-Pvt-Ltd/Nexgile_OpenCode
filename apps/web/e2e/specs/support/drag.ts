import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Drags one row onto another, as a person who sees both. Playwright's `dragTo` alone scrolls the target into view after it has pressed the
 * mouse on the source, and Chromium starts no drag when the page moved below the pressed mouse.
 */
export async function dragOnto(from: Locator, to: Locator): Promise<void> {
  await to.scrollIntoViewIfNeeded()
  await from.scrollIntoViewIfNeeded()
  await from.dragTo(to)
}

/** The same for what is dragged with the pointer's own events (a card of the board): it hears only a way of several steps. */
export async function dragInSteps(page: Page, from: Locator, to: Locator): Promise<void> {
  const middle = async (at: Locator): Promise<[number, number]> => {
    const box = (await at.boundingBox())!
    return [box.x + box.width / 2, box.y + box.height / 2]
  }
  const [x, y] = await middle(from)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 10, y + 10, { steps: 4 })
  await page.mouse.move(...(await middle(to)), { steps: 10 })
  await page.mouse.up()
}

/**
 * Picks a line of the Feedback desk up and lets it go in the middle of another. `hover` waits until the line stands still: a list that is
 * still filling moves it away from under the pointer, and then nothing is picked up.
 */
export async function dragOnDesk(from: Locator, to: Locator): Promise<void> {
  const page = from.page()
  await from.hover()
  const a = (await from.boundingBox())!
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 - 12, { steps: 4 })
  await expect(page.locator('[data-desk-overlay]')).toBeVisible()
  // near an edge the list scrolls under the pointer: whoever drags follows the line to where it is now
  await expect(async () => {
    const now = (await to.boundingBox())!
    await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2, { steps: 8 })
    await expect(page.locator('[data-desk-over]')).toHaveCount(1, { timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.mouse.up()
}
