/** A line on which nothing new arrives for a while. */
import type { Page } from '@playwright/test'

/** From now on the page hears nothing new, until somebody calls what comes back. What changes something goes through. */
export async function holdAnswers(page: Page): Promise<() => void> {
  let letGo = (): void => {}
  const held = new Promise<void>((done) => (letGo = done))
  await page.route(/\/api\/v1\//, async (route) => {
    if (route.request().method() === 'GET') await held
    await route.continue()
  })
  return letGo
}
