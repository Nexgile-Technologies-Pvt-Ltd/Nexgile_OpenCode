/**
 * Three customers are called Anna Miller, and the agent takes the first (#2215): whoever is asked sees all of them side by side above the buttons, and gives the
 * agent the right one with one press and a yes.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const record = (key: string, city: string, email: string) => ({ key, name: 'Anna Miller', values: [{ field: 'email', value: email }, { field: 'address.city', value: city }] })
const SEVERAL = {
  paths: ['/customer/id'], by: 'name', name: 'Anna Miller', took: record('K-1', 'Hamburg', 'anna.miller@one.test'), more: 0, tells: 'nothing', isTheirs: false, from: { observationId: 'obs-1', list: 'customers' },
  others: [{ ...record('K-2', 'Berlin', 'a.miller@two.test'), puts: { '/customer/id': 'K-2' } }, { ...record('K-3', 'Munich', 'anna@three.test'), puts: { '/customer/id': 'K-3' } }],
}

test('whoever is asked sees all with this name side by side, and gives the agent the right one', async ({ context, bench }) => {
  const role = `movers-${crypto.randomUUID().slice(0, 8)}`
  const move = { role, caseKey: 'M-1', title: 'Change the address of a customer M-1', input: { customer: { id: 'K-1' }, street: 'Lindenstr. 5' }, amount: null, limits: [], agent: 'mover', askedBy: 'one-of-several-check', because: null }
  const asked = await bench.tell('ask', { ...move, oneOf: [SEVERAL] })
  const first = await bench.tell('ask', { ...move, caseKey: 'M-2', title: 'Change the address of a customer M-2', oneOf: [{ ...SEVERAL, others: [], isCut: true }] })
  const list = await bench.tell('ask', { ...move, caseKey: 'M-3', title: 'Send an order again M-3', askedBy: 'action:send-again', oneOf: [{ ...SEVERAL, by: 'list', name: null }] })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('3 records fit “Anna Miller”', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('This request takes K-1. Nothing in the case says which one is meant. Compare them, or ask whoever wrote.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Several records fit what was said, and this names one of them. So a person decides which one is meant.')
  const table = main.getByRole('table', { name: 'What tells them apart' })
  await expect(table.getByRole('row')).toHaveCount(4)
  await expect(table.getByRole('row', { name: /K-1/ })).toContainText('In this request')
  await expect(table.getByRole('row', { name: /K-2/ })).toContainText('Berlin')
  const berlin = main.getByRole('button', { name: 'No, take K-2 (a.miller@two.test)' })
  await expect(main.getByRole('button', { name: 'No, take K-3 (anna@three.test)' })).toBeVisible()
  expect((await title.boundingBox())!.y).toBeLessThan((await berlin.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('3 Datensätze passen zu „Anna Miller“', { exact: true })).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await berlin.click()
  await fits(page)
  await expect(main.getByText('You said no to “Change the address of a customer M-1”.')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', decisions: [{ answer: 'no', reason: 'K-2 is meant, and not K-1.', wanted: { customer: { id: 'K-2' }, street: 'Lindenstr. 5' } }] })

  // only the first one was looked at: nobody reads a number, and there is nothing to press
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${first.id}`)
  await expect(main.getByText('There can be more than one “Anna Miller”', { exact: true })).toBeVisible()
  await expect(table.getByRole('row')).toHaveCount(2)
  await expect(main.getByRole('button', { name: /^No, take/ })).toHaveCount(0)
  await fits(page)

  // nobody has said a name: one sentence, and the others open below it
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${list.id}`)
  await expect(table).toBeHidden()
  await main.getByText('Compare them', { exact: false }).click()
  await expect(table).toBeVisible()
  await expect(main.getByRole('button', { name: /^No, take/ })).toHaveCount(0)
  await fits(page)
})
