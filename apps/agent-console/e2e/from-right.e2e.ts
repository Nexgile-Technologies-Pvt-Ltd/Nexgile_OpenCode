/**
 * People whose names run from right to left (#2215): "Anna pays <name> 12.50 EUR" stands on the page in this order, also when the name is in Arabic or Hebrew. What goes
 * to the Runtime and into the clipboard is the name itself, without the signs that hold it in its place.
 */
import type { Page } from '@playwright/test'
import { answerInArabic, misplaced } from '@nexgile/ui/from-right-looks'
import { expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { settled } from './support/settled.ts'

const ARABIC = /[\u0590-\u08ff]/
const main = (page: Page) => page.getByRole('main')
async function inOrder(page: Page): Promise<void> {
  await expect(main(page)).toContainText(ARABIC)
  await settled(page)
  expect(await misplaced(page), page.url()).toEqual([])
}

test('a run, its steps, its agents, its events and who has access: every name and every amount stands where the sentence has it', async ({ bench, context }) => {
  test.slow()
  await allowClipboard(context)
  const { id } = await bench.tell('timedRun', { area: 'equinox', kind: 'letter' })
  await bench.signInAs(context, 'Ada Admin', { equinox: ['administrator'] })
  const page = await context.newPage()
  await answerInArabic(page)
  for (const path of [`runs/${id}`, `runs/${id}/steps`, `runs/${id}/agents`, `runs/${id}/events`, 'access']) {
    await page.goto(`${bench.address}/areas/equinox/${path}`)
    await inOrder(page)
  }

  // whoever copies a line has the line, and a search finds it again
  const line = main(page).getByText(ARABIC).first()
  expect(await line.textContent()).toMatch(/[\u2068\u2069]/)
  await line.selectText()
  await page.keyboard.press('ControlOrMeta+C')
  const copied = await pasted(page)
  expect(copied).toMatch(ARABIC)
  expect(copied).not.toMatch(/[\u2068\u2069]/)
})

test('an approval with names in Arabic: the sentences are in order, and the decision goes to the Runtime as the person has written it', async ({ bench, context }) => {
  const role = `lead-${Math.random().toString(36).slice(2, 10)}`
  const { id } = await bench.tell('ask', { role, isOfRefund: true, caseKey: 'INV-77', standIn: 'finance-head', reads: [{ tool: 'get-invoice', output: { invoice: 'Bill of Mrs Miller', open: '800.00' } }] })
  await bench.signInAs(context, 'Mia Miller', { finance: [role, 'approver'] })
  const page = await context.newPage()
  await answerInArabic(page)
  const sent: string[] = []
  page.on('request', (request) => sent.push(request.postData() ?? ''))
  await page.goto(`${bench.address}/areas/finance/inbox`)
  await inOrder(page)
  await page.goto(`${bench.address}/areas/finance/inbox/${id}`)
  await inOrder(page)
  await main(page).getByRole('button', { name: /800/ }).click()
  await expect.poll(async () => (await (await page.request.get(`${bench.address}/api/v1/areas/finance/approvals/${id}`)).json()).state).toBe('given')
  await inOrder(page)
  expect(sent.join('\n')).not.toMatch(/[\u2068\u2069]/)
})
