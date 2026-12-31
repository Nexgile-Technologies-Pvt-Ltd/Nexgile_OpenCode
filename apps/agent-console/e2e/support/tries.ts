/** Trying the actions of a ready connection on its page, with an account of the area: what the browser tests of the systems in depth have in common (#2136, #2137, #2143). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './axe.ts'
import { type Bench, expect } from './bench.ts'
import { fits } from './fits.ts'
import { settled } from './settled.ts'

export const main = (page: Page) => page.getByRole('main')
export const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
export const tries = (page: Page) => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
export const details = (page: Page, action: string) => main(page).getByRole('region', { name: action, exact: true })

/** Which system a connection of the bench leads to, when it is not Microsoft 365. */
const SYSTEMS: Record<string, string> = { papers: 'google-workspace' }
/** The page of the system with this connection and this action, after somebody has given their account to the area. */
export async function open(page: Page, bench: Bench, context: BrowserContext, connection: string, action: string): Promise<void> {
  await bench.signInAs(context, 'Adam Admin', { workbench: ['administrator'] })
  const system = SYSTEMS[connection] ?? 'microsoft-365'
  await page.goto(`${bench.address}/areas/workbench/connections/ready/${system}/accounts`)
  const first = page.getByRole('link', { name: `Connect an account: ${connection}` })
  await expect(first.or(page.getByRole('link', { name: `Connect another account: ${connection}` }))).toBeVisible()
  if (await first.isVisible()) {
    await first.click()
    await page.getByRole('button').click()
    // one of them shows the accounts as links, and the other one as buttons
    await page.getByRole('link', { name: 'Adam Admin' }).or(page.getByRole('button', { name: /Adam Admin/ })).click()
    await expect(main(page)).toContainText('admin@acme.test')
  }
  await page.goto(`${bench.address}/areas/workbench/connections/ready/${system}?connection=${connection}&action=${action}`)
  await expect(form(page)).toBeVisible()
}

/** Tries an action with these values, each field by the beginning of its name. What the example of the action has beside them is taken out first. */
export async function press(page: Page, action: string, fields: Record<string, string>, { empty = [], chosen = {} }: { empty?: string[]; /** What is chosen in a group of round buttons. */ chosen?: Record<string, string> } = {}): Promise<Locator> {
  await main(page).getByRole('link', { name: action, exact: true }).first().click()
  await expect(page.getByRole('heading', { name: `Try it: ${action}` })).toBeFocused()
  await settled(page)
  // the fields that nobody needs, of the form and of each row in a list
  const shut = form(page).locator('button[aria-expanded="false"]', { hasText: /more fields? that/ })
  while ((await shut.count()) > 0) await shut.first().click()
  for (const [name, value] of [...empty.map((one) => [one, ''] as const), ...Object.entries(fields)]) {
    const box = form(page).getByLabel(new RegExp(`^${name}`)).first()
    if ((await box.evaluate(({ tagName }) => tagName, undefined, { timeout: 10_000 })) === 'SELECT') await box.selectOption(value)
    else await box.fill(value)
  }
  for (const [name, one] of Object.entries(chosen)) await form(page).getByRole('group', { name: new RegExp(`^${name}`) }).getByRole('radio', { name: one, exact: true }).check()
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works', { timeout: 30_000 })
  return tries(page).first()
}
/** The page takes no answer in the first 0.7 seconds of a question, because nobody has read it yet. */
export async function yes(one: Locator): Promise<Locator> {
  await expect(one).toHaveAttribute('data-state', 'waits')
  const button = one.getByRole('button', { name: 'Yes, do it', exact: true })
  await expect(button).toBeVisible()
  await one.page().waitForTimeout(800)
  await button.click()
  await done(one)
  return one
}
export const done = (one: Locator) => expect(one).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
/** What an answer says in this line. */
export const told = async (one: Locator, name: string): Promise<string> => (await one.locator('dt', { hasText: new RegExp(`^${name}$`) }).first().locator('xpath=following-sibling::dd').first().innerText()).trim()

/** On light and dark, on a wide screen and on two phones: nothing is cut off, and axe finds nothing. */
export async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await fits(page)
    await expectAccessible(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
  }
  await page.setViewportSize(before)
}
