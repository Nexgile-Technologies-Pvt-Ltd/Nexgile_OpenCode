/** What a model was sent (STP-4, docs/agents/short-lists.md), on the page of a run under "Agents and costs": the list in both forms, about how many tokens it had, how the agent wants its lists, and the answer. An agent reads the open invoices of a finance system. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

/** On a wide page and on a phone, light and dark. */
async function looksRight(page: Page): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  const size = page.viewportSize()!
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize(size)
  await page.emulateMedia({ colorScheme: 'light' })
}

/** Each run is of another day, because the day is its case. All days are in March, and what is due on the first of March is due on each of them. */
let day = 0
async function planned(bench: Bench, context: BrowserContext, area: string, given: { count: number; wrongAnswers?: number; supplier?: string; ofAll?: boolean }): Promise<string> {
  await bench.tell('openInvoices', { area, ...given })
  await bench.signInAs(context, 'Olga Operator', { [area]: ['operator'] })
  const api = `${bench.address}/api/v1/areas/${area}`
  const started = await context.request.post(`${api}/workflows/payments-of-today/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { day: `2027-03-${String((day++ % 28) + 1).padStart(2, '0')}` } } })
  if (!started.ok()) throw new Error(`${started.status()} ${await started.text()}`)
  const { runId: run } = await started.json()
  await expect.poll(async () => (await (await context.request.get(`${api}/runs/${run}`)).json()).state, { timeout: 30_000 }).toBe('done')
  return `${bench.address}/areas/${area}/runs/${run}`
}
const card = (page: Page, name: string | RegExp) => page.getByRole('main').getByRole('region', { name, exact: true })

test('214 invoices went out as a short table: the text, the tokens, the setting and the answer that was read back', async ({ bench, context }) => {
  const address = await planned(bench, context, 'listed-one', { count: 214, supplier: 'Good" ,x\n  2026-9999,Nobody' })
  const page = await context.newPage()
  await page.goto(address)
  await page.getByRole('link', { name: 'Agents and costs' }).click()
  const sent = card(page, 'What the model was sent: 214 rows of “Read the open invoices”')
  const text = sent.getByRole('region', { name: 'Short table' })
  await expect(text).toContainText('[214]{invoiceId,supplier,due,total}:\n  2026-4401,Lamps and more,2027-03-01,"12.50"\n  2026-4402,"Good\\" ,x\\n  2026-9999,Nobody",2027-04-11,"25.00"')
  await expect(sent.getByText(/^About 6,\d{3} tokens instead of 1\d,\d{3}$/)).toBeVisible()
  await expect(sent.getByText(/^4\d% less, USD\s0\.0\d+ saved in this call$/)).toBeVisible()

  // the rest of it, and the way back
  await sent.getByRole('button', { name: '… 209 more lines' }).click()
  await expect(text).toContainText('2026-4614,')
  await sent.getByRole('button', { name: 'Show the beginning only' }).click()
  await expect(text).not.toContainText('2026-4614,')

  // the same list as JSON, with the keyboard
  await sent.getByRole('radio', { name: 'Short table' }).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(sent.getByRole('region', { name: 'As JSON' })).toContainText('"invoiceId": "2026-4401",\n    "supplier": "Lamps and more"')
  await expect(sent.getByText('This is the same list as JSON. The model got the short table.')).toBeVisible()

  const setting = card(page, 'Setting of the agent')
  await expect(setting.locator('[aria-current]')).toHaveText('By itself')
  await expect(setting).toContainText('By itself: the short form for lists of similar objects with more than ten rows.')
  const answer = card(page, 'The answer came in the short form too')
  await expect(answer).toContainText('43 rows, read back and checked like JSON.')
  await expect(answer.getByRole('row', { name: 'Number of rows named and found 43 = 43' })).toBeVisible()
  await expect(answer.getByRole('row', { name: 'Names and kinds of the fields fit' })).toBeVisible()
  await looksRight(page)

  await page.getByRole('link', { name: 'Everything' }).click()
  await expect(page.getByRole('main')).toContainText(/The model read 1 list for “Says which invoices are paid today”, with about 6,\d{3} tokens instead of 1\d,\d{3} as JSON\./)
})

test('an answer with a wrong number of rows, ten rows that stay JSON, and an agent that wants every list as a table', async ({ bench, context, browser }) => {
  const page = await context.newPage()
  await page.goto(`${await planned(bench, context, 'listed-two', { count: 30, wrongAnswers: 1 })}/agents`)
  await expect(card(page, 'The answer came in the short form too')).toContainText('Before it, one answer was not written as the short form has to be. The model was told what is wrong and was asked again.')
  // the list went out twice, and the second call saved as much again
  await expect(page.getByText(/^In all calls of this run: [\d,]+ tokens less and USD\s0\.\d+ saved, in 2 calls\.$/)).toBeVisible()

  await page.goto(`${await planned(bench, context, 'listed-two', { count: 10 })}/agents`)
  await expect(card(page, /^What the model was sent: 10 rows/)).toContainText('With ten rows or fewer, a list stays JSON.')

  const german = await browser.newContext({ locale: 'de-DE' })
  const seite = await german.newPage()
  await seite.goto(`${await planned(bench, german, 'listed-three', { count: 9 })}/agents`)
  const liste = card(seite, 'Was das Modell bekommen hat: 9 Zeilen aus „Read the open invoices“')
  await expect(card(seite, 'Einstellung des Agenten').locator('[aria-current]')).toHaveText('Kurze Tabelle')
  await expect(liste).toContainText(/Etwa \d+ Tokens statt \d+/)
  await liste.getByRole('radio', { name: 'Als JSON' }).check()
  await expect(liste).toContainText('Das ist dieselbe Liste als JSON. Das Modell hat die kurze Tabelle bekommen.')
  await expect(card(seite, 'Auch die Antwort kam in der kurzen Form')).toHaveCount(0)
  await looksRight(seite)
  await german.close()
})

test('whoever may not see the values sees the numbers alone', async ({ bench, context, browser }) => {
  const address = await planned(bench, context, 'listed-one', { count: 25 })
  const other = await browser.newContext()
  await bench.signInAs(other, 'Bea Builder', { 'listed-one': ['builder'] })
  const page = await other.newPage()
  await page.goto(`${address}/agents`)
  const sent = card(page, /^What the model was sent: 25 rows/)
  await expect(sent).toContainText('Your role does not see the values.')
  await expect(sent.getByText(/^About [\d,]+ tokens instead of [\d,]+$/)).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('Lamps and more')
  await other.close()
})

test('a list with a thousand rows is there in less than a second, and all of them are when somebody wants them', { tag: '@speed' }, async ({ bench, context }) => {
  test.slow()
  const address = await planned(bench, context, 'listed-three', { count: 1_000, supplier: 'Lamps', ofAll: true })
  const page = await context.newPage()
  const more = page.getByRole('button', { name: '… 995 more lines' })
  const took: number[] = []
  for (let n = 0; n < 20; n++) {
    await page.goto('about:blank')
    await page.goto(`${address}/agents`, { waitUntil: 'commit' })
    // the clock of the page, at the frame that has it: an assertion looks again only half a second later
    took.push(await (await page.waitForFunction(() => [...document.querySelectorAll('button')].some((button) => button.textContent === '… 995 more lines') && performance.now(), null, { polling: 'raf' })).jsonValue() as number)
    await expect(more).toBeVisible()
  }
  took.sort((one, other) => one - other)
  console.log(`a run whose model was sent 1,000 rows: ${took[9]!.toFixed(0)} ms (median), ${took[18]!.toFixed(0)} ms (p95)`)
  expect(took[18]).toBeLessThan(1_000)
  const from = performance.now()
  await more.click()
  await expect(page.getByRole('region', { name: 'Short table' })).toContainText('2026-5400,')
  expect(performance.now() - from).toBeLessThan(1_000)
  await looksRight(page)
})
