/** A run that waits for its turn at a model whose account takes only so many questions in a minute (#2215): its page and the list say so, and nobody has to do anything. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'

const WAITS = /^Waits since .+ for its turn to ask a model: the account there takes only so many questions in a minute\. It goes on by itself$/

test('a run that waits for its turn at a model says so, and goes on by itself', async ({ context, bench }) => {
  test.setTimeout(120_000)
  await bench.signInAs(context, 'Olga Operator', { headland: ['operator'] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await bench.tell('bookings', { area: 'headland' })
  // the model answers, so it is not away when it refuses the next one
  await bench.tell('book', { area: 'headland', invoiceId: 'INV-first' })
  await bench.tell('refuses', { invoiceId: 'INV-turn', status: 429, isModel: true })
  const { runId } = await bench.tell('book', { area: 'headland', invoiceId: 'INV-turn', waits: true })

  // the page of a run looks again by itself, and the list when somebody opens it
  await page.goto(`${bench.address}/areas/headland/runs/${runId}`)
  await expect(main.getByText(WAITS)).toBeVisible({ timeout: 20_000 })
  await expectAccessible(page)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true })
  await page.goto(`${bench.address}/areas/headland/runs`)
  const row = main.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'INV-turn' }) })
  await expect(row.getByText(WAITS)).toBeVisible()
  await expectAccessible(page)

  // it is no failure, and nobody has to repair anything
  await page.goto(`${bench.address}/areas/headland/problems`)
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(main.getByText('INV-turn')).toHaveCount(0)

  await bench.tell('refuses', { invoiceId: 'INV-turn', isModel: true })
  await page.goto(`${bench.address}/areas/headland/runs/${runId}`)
  // the vendor has asked for half a minute
  await expect(main.getByText('Done', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await expect(main.getByText(WAITS)).toHaveCount(0)
})
