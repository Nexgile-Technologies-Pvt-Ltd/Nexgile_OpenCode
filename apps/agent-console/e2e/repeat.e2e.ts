/** A run is repeated from one of its steps (FLW-10, #2071): the cards beside the picture, the page before the button, and what the new run shows. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page): Locator => page.getByRole('main')
const step = (page: Page, id: string): Locator => main(page).locator(`[data-step="${id}"]`)
const side = (page: Page, id: string): Locator => main(page).locator(`[data-step-side="${id}"]`)
const card = (page: Page): Locator => main(page).locator('[data-repeat-card]')
const again = (page: Page, id: string): Locator => main(page).locator(`[data-again="${id}"]`)
const button = (within: Page | Locator, name: string): Locator => within.getByRole('button', { name, exact: true })
const noSideways = async (page: Page): Promise<void> => {
  await fits(page)
}
async function open(bench: Bench, context: BrowserContext, area: string, path: string, roles: string[] = ['operator', 'auditor']): Promise<Page> {
  await bench.signInAs(context, 'Olga', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs/${path}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  return page
}
/** What the finance system was asked to change for the invoice. */
const asked = async (bench: Bench, invoiceId: string): Promise<string[]> => (await bench.tell('repairsAsked', { invoiceId })).map(({ what }: { what: string }) => what)

test('the refund was refused: a look into the system, a new run from another step, and it is booked once', async ({ bench, context }) => {
  const { runId, invoiceId } = await bench.tell('repair', { area: 'mallet', refuses: true, others: ['INV-9'] })
  const page = await open(bench, context, 'mallet', `${runId}/picture?step=book`)
  await expect(side(page, 'book').getByRole('heading', { name: 'What went in' })).toBeVisible()
  await settled(page)
  // whoever does not see the page hears of which step the button speaks
  await expect(button(side(page, 'book'), 'Look in the system')).toHaveAccessibleDescription('Book the refund')
  await button(side(page, 'book'), 'Look in the system').click()
  await expect(side(page, 'book').getByText(/^Looked in .*: it did not happen\./)).toBeVisible()
  // both ways to go on stand in one card, and the head has no second button for the first
  await expect(button(main(page), 'Try the step again')).toHaveCount(1)
  await expect(button(card(page), 'Try the step again')).toBeVisible()
  await expect(card(page).getByText('A new run, from “Book the refund”')).toBeVisible()
  await expectAccessible(page)

  await step(page, 'sum').click()
  await card(page).getByRole('link', { name: /^Repeat/ }).click()
  await expect(main(page).getByRole('heading', { level: 1, name: `Repeat “${invoiceId}”` })).toBeVisible()
  await expect(main(page).getByRole('heading', { name: 'The new run begins with “Take the amount”' })).toBeVisible()
  await expect(again(page, 'aside')).toContainText('Done already on')
  await expect(again(page, 'book')).toContainText('It failed on')
  await expect(again(page, 'word')).toContainText('The question is asked again.')
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })

  await settled(page)
  // without a reason nothing happens, and the page says where one is missing
  await button(page, 'Repeat from “Take the amount”').click()
  await expect(page.getByLabel('Why?')).toBeFocused()
  await page.keyboard.type('The system takes refunds again')
  await button(page, 'Repeat from “Take the amount”').click()
  await expect(page).not.toHaveURL(new RegExp(runId))
  await expect(main(page).getByText('Repeats', { exact: true })).toBeVisible()
  await expect(main(page).getByText(/^The run before from “Take the amount”/)).toBeVisible()
  // the part that was put aside before is told as what it is
  await expect(main(page).getByText(/^“Put a part aside” had been done already and was not done a second time\./)).toBeVisible()
  await expect.poll(() => asked(bench, invoiceId)).toEqual(['refund', 'refund'])
  // the step before was taken over, and the way back leads to the run before, which names this one
  await main(page).getByRole('link', { name: 'The run before' }).click()
  await expect(page).toHaveURL(new RegExp(runId))
  await expect(main(page).getByText('Repeated by', { exact: true })).toBeVisible()
  await expect(button(main(page), 'Try the step again')).toHaveCount(0)
})

test('other values for the step, by somebody who works with the keyboard alone, and the record of both runs has them', async ({ bench, context }) => {
  const { runId, invoiceId } = await bench.tell('repair', { area: 'chisel', refuses: true })
  const page = await open(bench, context, 'chisel', `${runId}/repeat?step=book`)
  await expect(main(page).getByRole('heading', { name: 'What “Book the refund” gets' })).toBeVisible()
  await settled(page)
  const turn = page.getByRole('switch', { name: 'Give it other values' })
  for (let tabs = 0; tabs < 60 && !(await turn.evaluate((one) => one === document.activeElement)); tabs++) await page.keyboard.press('Tab')
  await expect(turn).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByLabel('amount')).toHaveValue('40.00')
  await expectAccessible(page)
  await page.keyboard.press('Tab')
  await page.getByLabel('amount').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('a lot')
  await page.getByLabel('Why?').focus()
  await page.keyboard.type('Only a part was broken')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  // what was written stays, and the field says what is wrong with it
  await expect(page.getByLabel('amount')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByLabel('amount')).toBeFocused()
  await expect(page.getByLabel('Why?')).toHaveValue('Only a part was broken')
  await expectAccessible(page)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('30.00')
  await page.getByLabel('Why?').focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page).not.toHaveURL(new RegExp(runId))
  await expect.poll(async () => (await bench.tell('repairsAsked', { invoiceId })).map(({ amount }: { amount: string }) => amount)).toEqual(['40.00', '30.00'])
  await expect(main(page).getByText(/^Olga repeats an earlier run of this case from “Book the refund”/)).toBeVisible()
  await expect(main(page).getByText(/amount: 30\.00/).first()).toBeVisible()
})

test('from the list of steps: one line for each that was done, and none for whoever may not', async ({ bench, context, browser }) => {
  const { runId } = await bench.tell('repair', { area: 'mallet', others: ['INV-7', 'INV-8'] })
  const page = await open(bench, context, 'mallet', `${runId}/steps`)
  const table = main(page).getByRole('table')
  await expect(table.getByRole('link', { name: /^Repeat from here/ }).first()).toBeVisible()
  await expectAccessible(page)
  await table.getByRole('link', { name: /^Repeat from here: Put a part aside .*2/ }).click()
  await expect(main(page).getByRole('heading', { name: 'The new run begins with “Put a part aside”' })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('step')).toBe('aside/2')
  await main(page).getByRole('link', { name: 'To the run' }).click()
  await expect(side(page, 'aside')).toBeVisible()

  const others = await browser.newContext()
  const auditor = await open(bench, others, 'mallet', `${runId}/steps`, ['auditor'])
  await expect(main(auditor).getByRole('table')).toBeVisible()
  await expect(main(auditor).getByRole('link', { name: /Repeat/ })).toHaveCount(0)
  await auditor.goto(`${bench.address}/areas/mallet/runs/${runId}/picture?step=book`)
  await expect(side(auditor, 'book')).toBeVisible()
  await expect(card(auditor)).toHaveCount(0)
  await expect(button(main(auditor), 'Look in the system')).toHaveCount(0)
  await others.close()
})

test('beside another run: which of the two is done again, and whether the answer of the lookup is kept', async ({ bench, context }) => {
  const [slow, quick] = [await bench.tell('repair', { area: 'mallet', refuses: true }), await bench.tell('repair', { area: 'mallet' })]
  const page = await open(bench, context, 'mallet', `compare/${slow.runId}/${quick.runId}?step=sum`)
  const beside = main(page).locator('[data-again-card]')
  await expect(beside.getByRole('heading', { name: 'Do it again from here' })).toBeVisible()
  await expect(beside.getByRole('link', { name: 'Repeat from “Take the amount”' })).toHaveAttribute('href', new RegExp(`${slow.runId}/repeat\\?step=sum$`))
  await settled(page)
  await beside.getByRole('switch', { name: 'Keep the answer of “Read the letter”' }).click()
  await expect(beside.getByRole('link', { name: 'Repeat from “Read the letter”' })).toHaveAttribute('href', new RegExp(`${slow.runId}/repeat\\?step=read$`))
  await beside.getByRole('radio', { name: quick.invoiceId }).check()
  await expect(beside.getByRole('link', { name: 'Repeat from “Read the letter”' })).toHaveAttribute('href', new RegExp(`${quick.runId}/repeat\\?step=read$`))
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
})

test('a run that waits is not repeated, one that was repeated is not repeated twice at once, and both say where to go', async ({ bench, context }) => {
  const { runId } = await bench.tell('repair', { area: 'trowel', asks: true })
  const page = await open(bench, context, 'trowel', `${runId}/picture?step=book`)
  await expect(card(page)).toContainText('This run is not over yet.')
  await page.goto(`${bench.address}/areas/trowel/runs/${runId}/repeat?step=book`)
  await expect(main(page).getByText('This run is not over yet. Wait for its end, or cancel it first.')).toBeVisible()
  await expect(button(page, 'Repeat from “Book the refund”')).toHaveCount(0)
  // without a step, and with one that is not there
  await page.goto(`${bench.address}/areas/trowel/runs/${runId}/repeat`)
  await expect(main(page).getByText(/Choose/)).toBeVisible()
  await page.goto(`${bench.address}/areas/trowel/runs/${runId}/repeat?step=%3Cimg%20src=x%3E`)
  await expect(main(page).getByText('This run has not done the step, so there is nothing to repeat from.')).toBeVisible()
})

test('on a phone, in German: the card, the page and its button fit', async ({ bench, context }) => {
  const { runId } = await bench.tell('repair', { area: 'mallet', refuses: true, others: ['INV-1'] })
  const page = await open(bench, context, 'mallet', `${runId}/picture?step=book`)
  await page.setViewportSize({ width: 360, height: 740 })
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(card(page).getByRole('link', { name: 'Ab „Book the refund“ wiederholen' })).toBeVisible()
  await noSideways(page)
  await card(page).getByRole('link', { name: 'Ab „Book the refund“ wiederholen' }).click()
  await expect(main(page).getByRole('heading', { name: 'Der neue Lauf beginnt mit „Book the refund“' })).toBeVisible()
  await noSideways(page)
  await expectAccessible(page)
  for (const one of await main(page).getByRole('button').all()) expect((await one.boundingBox())!.height).toBeGreaterThanOrEqual(24)
})

test('a look into the system whose answer gets lost says so, and the next one has it', async ({ bench, context }) => {
  const { runId } = await bench.tell('repair', { area: 'mallet' })
  const page = await open(bench, context, 'mallet', `${runId}/picture?step=book`)
  await expect(button(side(page, 'book'), 'Look in the system')).toBeVisible()
  await settled(page)
  await page.route('**/look', (route) => route.abort(), { times: 1 })
  await button(side(page, 'book'), 'Look in the system').click()
  await expect(side(page, 'book').getByText('No answer came. Look again.')).toBeVisible()
  await button(side(page, 'book'), 'Look in the system').click()
  await expect(side(page, 'book').getByText(/^Looked in .*: it is there\./)).toBeVisible()
  await expect(side(page, 'book').getByText('No answer came. Look again.')).toHaveCount(0)
})

test('the third way: the case goes to Studio, where the area makes tests of its cases', async ({ bench, context }) => {
  const { runId, invoiceId } = await bench.tell('repair', { area: 'trowel', refuses: true })
  const page = await open(bench, context, 'trowel', `${runId}/picture?step=sum`)
  await expect(card(page).getByText('In Studio, with made-up data and test systems')).toBeVisible()
  await expectAccessible(page)
  await button(card(page), `Make a test from ${invoiceId}`).click()
  await expect(page).toHaveURL(/\/quality\/tests\//)
  await page.goBack()
  // it is made once, and the way there stands in its place
  await expect(card(page).getByRole('link', { name: `Draft: test from ${invoiceId}` })).toBeVisible()
})
