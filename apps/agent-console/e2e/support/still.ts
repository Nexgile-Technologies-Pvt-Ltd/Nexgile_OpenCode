import { expect, type Locator } from '@playwright/test'

/**
 * Brings it into sight, and waits until it stands still there. A list gives its cards their true height a moment after they came into sight, and what
 * stands below them moves once more: in WebKit under a press that comes at once, which no person does.
 */
export async function inSight(one: Locator): Promise<Locator> {
  await one.scrollIntoViewIfNeeded()
  let before = ''
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await one.boundingBox())
        const isStill = now === before
        before = now
        return isStill
      },
      { intervals: [150] },
    )
    .toBe(true)
  return one
}
