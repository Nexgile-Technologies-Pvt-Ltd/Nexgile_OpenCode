import type { Locator, Page } from '@playwright/test'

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
