/**
 * A form that stays open after it was saved (END-5, #2215): on a slow line its window goes only when the page knows what holds. Otherwise the fields would show for a moment
 * what stood there before, and the words of whoever goes on at once would be lost.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')

/** From now on the page hears nothing new, until `let go`. What changes something goes through. */
async function holdAnswers(page: Page): Promise<() => void> {
  let letGo = (): void => {}
  const held = new Promise<void>((done) => (letGo = done))
  await page.route(/\/api\/v1\//, async (route) => {
    if (route.request().method() === 'GET') await held
    await route.continue()
  })
  return letGo
}
const saved = (page: Page) => page.waitForResponse((answer) => answer.request().method() !== 'GET' && answer.ok() && answer.url().includes('/api/v1/'))

/** What is written in `field` is saved on a slow line. `press`, `reason` and `now`: the button of the form, and in its window the field and the button. */
async function savedSlowly(page: Page, field: Locator, { press, reason, now }: { press: Locator; reason: string; now: string }): Promise<void> {
  const next = await field.inputValue()
  await settled(page)
  await press.click()
  await dialog(page).getByLabel(reason).fill('The line is slow')
  const letGo = await holdAnswers(page)
  const answer = saved(page)
  await dialog(page).getByRole('button', { name: now, exact: true }).click()
  await answer
  // it is done, and the page has not heard yet what holds: so nobody can write into the form, and it does not show what was there before
  await expect(dialog(page)).toContainText('Being sent…')
  await expect(field).toHaveValue(next)
  letGo()
  await expect(dialog(page)).toHaveCount(0)
  // looked at once, and not until it is right
  expect(await field.inputValue()).toBe(next)
}

test('an alert', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { penny: ['administrator'] })
  await page.goto(`${bench.address}/areas/penny/alerts`)
  const rule = { when: { kind: 'runs_failed', percent: 5 }, tell: [{ by: 'email', roles: ['operator'] }] }
  expect((await page.request.put(`${bench.address}/api/v1/areas/penny/alerts/slow-line`, { headers: { origin: new URL(bench.address).origin }, data: { rule, secrets: {}, replaces: null, reason: 'For a test' } })).status()).toBe(200)
  await page.reload()
  await page.locator('[data-alert="slow-line"]').getByRole('link').first().click()
  const field = main(page).getByLabel('More than', { exact: true })
  await field.fill('8')
  await savedSlowly(page, field, { press: main(page).getByRole('button', { name: 'Keep', exact: true }), reason: 'Reason, for the record', now: 'Keep it now' })
})

test('a limit of a connection', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { apiary: ['administrator'] })
  await page.goto(`${bench.address}/areas/apiary/connections/new-http`)
  const [REASON, now] = ['Reason, for the record', 'Save now']
  await main(page).getByLabel('Name of the connection').fill('slow-line')
  await main(page).getByLabel('Address', { exact: true }).fill('https://hives.example.com')
  await main(page).getByRole('radio', { name: 'Nothing' }).check()
  await settled(page)
  await main(page).getByRole('button', { name: 'Connect it' }).click()
  await dialog(page).getByLabel(REASON).fill('For a test')
  await dialog(page).getByRole('button', { name: now }).click()
  await expect(main(page).getByRole('heading', { level: 2, name: 'slow-line' })).toBeVisible()
  const limit = main(page).getByLabel('Most requests in a second')
  await main(page).getByText('Its own authority, a description and limits').click()
  await limit.fill('7')
  await savedSlowly(page, limit, { press: main(page).getByRole('button', { name: 'Save', exact: true }), reason: REASON, now })
})

test('a card with a draft of its own', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { abode: ['administrator'] })
  await page.goto(`${bench.address}/areas/abode/overview`)
  const card = main(page).getByRole('region', { name: 'Harmful content' })
  await settled(page)
  await card.getByRole('button', { name: 'Look for harmful content' }).click()
  const hate = card.getByRole('combobox', { name: 'Hate' })
  await hate.selectOption({ label: 'Stop from “low”' })
  await savedSlowly(page, hate, { press: card.getByRole('button', { name: 'Save' }), reason: 'Why? It stands in the record.', now: 'Save' })
})

test('the list of models of a role, also when the first answer after it is a mistake of the Runtime', async ({ page, context, bench }) => {
  await bench.tell('testedBookings', { area: 'anvil', models: ['large'] })
  await bench.signInAs(context, 'Adam Admin', { anvil: ['administrator'] })
  await page.goto(`${bench.address}/areas/anvil/models`)
  const role = main(page).getByRole('region', { name: 'Role “main”', exact: true })
  await settled(page)
  const models = role.getByRole('list', { name: /^Models of the role/ }).locator(':scope > li')
  await models.nth(2).getByRole('button').click()
  await dialog(page).getByRole('button', { name: 'Take it out of the list' }).click()
  await expect(role).toContainText('It is not saved yet')
  await settled(page)
  await role.getByRole('button', { name: 'Save' }).click()
  await dialog(page).getByLabel('Reason, for the record').fill('The line is slow')
  let mistakes = 0
  await page.route(/\/areas\/anvil\/models$/, (route) => (mistakes++ === 0 ? route.fulfill({ status: 503, json: { error: { code: 'internal', message: 'One moment.', requestId: 'r-1' } } }) : route.fallback()))
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(main(page)).toContainText('r-1')
  await main(page).getByRole('button', { name: 'Try again' }).first().click()
  // the page is drawn anew, and what was saved is no change that somebody still has to save
  await expect(models).toHaveCount(2)
  await expect(page.getByText('It is not saved yet')).toHaveCount(0)
})
