/** The form of a provider that somebody fills in by hand: for the clouds, and for servers that answer like OpenAI (docs/agents/models.md). */
import { expect, type Locator, type Page } from '@playwright/test'

const main = (page: Page) => page.getByRole('main')

/** From the page of the models to the button that opens the form. */
export async function toByHand(page: Page): Promise<Locator> {
  await main(page).getByRole('link', { name: '+ Add a provider' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Add a provider' })).toBeFocused()
  return main(page).getByRole('button', { name: 'Fill it in by hand' })
}
/** The form itself, open. */
export async function byHand(page: Page): Promise<Locator> {
  await (await toByHand(page)).click()
  return page.getByRole('dialog')
}
