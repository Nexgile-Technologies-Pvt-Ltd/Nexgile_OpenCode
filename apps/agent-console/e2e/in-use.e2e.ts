/** A colleague has open what a run wants to change (docs/agents/gateway.md#when-somebody-has-it-open): the run waits, its page says why, and it goes on when they have closed it. */
import type { BrowserContext, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'

const AREA = 'ajar'
const main = (page: Page) => page.getByRole('main')

async function open(bench: Bench, context: BrowserContext, path: string): Promise<Page> {
  await bench.signInAs(context, 'Otto Operator', { [AREA]: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/${path}`)
  return page
}

test('a run waits while a colleague has the invoice open, its page says so with their name, and it goes on by itself when they have closed it', async ({ bench, context }) => {
  // it asks again after 10, 20 and 40 seconds
  test.setTimeout(240_000)
  await bench.tell('bookings', { area: AREA, pays: true, sponsor: 'Paula Sponsor' })
  await bench.tell('financeSays', { status: 423, words: 'The invoice is open at Mia Ott.' })
  const { times: before } = await bench.tell('arrived')
  const { runId } = await bench.tell('book', { area: AREA, workflow: 'pay', invoiceId: 'INV-open', waits: true })
  const page = await open(bench, context, `runs/${runId}`)
  await expect(main(page).getByText(/^Waits since .+, because somebody else has open what it wants to change\. It is tried again on .+/)).toBeVisible()
  await expect(main(page)).toContainText('“Book a refund” waits, because somebody else has it open over there. Nothing was changed, and it is tried again by itself.')
  await expect(main(page)).toContainText('The invoice is open at Mia Ott.')
  await expect(main(page)).not.toContainText('could not')
  await looksRight(page)

  // the list of the runs says the same, and nothing of it is a trouble
  const list = await context.newPage()
  await list.goto(`${bench.address}/areas/${AREA}/runs`)
  await expect(main(list)).toContainText(/because somebody else has open what it wants to change/)

  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText(/Wartet seit .+, weil jemand anderes offen hat, was geändert werden soll\. Nächster Versuch: /)
  await expect(main(page)).toContainText('wartet, weil jemand anderes es dort offen hat. Es wurde nichts geändert, und es wird von selbst wieder versucht.')
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }

  // they close it, and nobody does anything here
  await bench.tell('financeSays')
  await bench.tell('ends', { area: AREA, runId })
  await expect(main(page)).not.toContainText('Nächster Versuch')
  expect(await bench.tell('arrived')).toEqual({ times: before + 1 })
})
