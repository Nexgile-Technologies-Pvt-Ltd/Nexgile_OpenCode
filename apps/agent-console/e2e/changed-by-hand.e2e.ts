/**
 * Somebody has put something right by hand in the business system, and a run wants to change it back (#2215): whoever is asked sees above the buttons what stands there now and what
 * a yes puts there again, comes to the run that did it, and to the no of before.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'

test('whoever is asked sees what stands there now beside what a yes puts there again', async ({ context, bench }) => {
  const role = `limits-${crypto.randomUUID().slice(0, 8)}`
  const limit = { role, caseKey: 'C-1042', title: 'Set the credit limit of C-1042', input: { customer: 'C-1042', credit_limit: '10000.00' }, amount: null, limits: [], agent: 'limits', askedBy: 'changed-back-check', because: null }
  const before = await bench.tell('ask', { ...limit, caseKey: 'C-1000', title: 'Set the credit limit of C-1000' })
  const back = { attemptId: 'done-before', runId: before.run, at: '2026-12-14T09:12:00.000Z', about: 'value', fields: [{ field: 'credit_limit', now: '5000.00', wanted: '10000.00' }] }
  const asked = await bench.tell('ask', { ...limit, putsBack: back })
  const again = await bench.tell('ask', { ...limit, caseKey: 'C-1043', putsBack: { ...back, saidNo: { approvalId: before.id, at: '2026-12-16T08:00:00.000Z' } } })
  const list = await bench.tell('ask', { ...limit, caseKey: 'C-1044', putsBack: { ...back, fields: [], takenBack: { attemptId: 'taken-back', person: null, at: '2026-12-15T08:00:00.000Z' } } })
  const theirs = await bench.tell('ask', { ...limit, caseKey: 'C-1045', putsBack: { ...back, fields: [], isTheirs: true } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('Somebody has changed this since', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText(/^This was done here on 14 Dec 2026, .+, and it has been changed in the system since then\. A yes changes it back\./)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('The same was done here before, and somebody or another agent has changed it since. So a person decides whether that change is undone.')
  const row = main.getByRole('table', { name: 'What stands there now, and after a yes' }).getByRole('row').nth(1)
  await expect(row.getByText('5000.00')).toBeVisible()
  await expect(row.getByText('10000.00')).toBeVisible()
  await expect(main.getByText('Find out who changed it, and why.', { exact: false })).toBeVisible()
  const no = main.getByRole('button', { name: 'No, with a reason' })
  expect((await title.boundingBox())!.y).toBeLessThan((await no.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Das hat seitdem jemand geändert', { exact: true })).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  // somebody has said no to the same before: the way to that request
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${again.id}`)
  await expect(main.getByText('Somebody was asked about the same on 16 Dec 2026', { exact: false })).toBeVisible()
  await fits(page)
  await main.getByRole('link', { name: 'Open that request' }).click()
  await expect(page).toHaveURL(new RegExp(`/inbox/${before.id}$`))

  // on a list there is no value to set beside another one
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${list.id}`)
  await expect(main.getByText(/and somebody took it back on 15 Dec 2026, .+\. A yes does it once more\./)).toBeVisible()
  await expect(main.getByText('What had been done is not there any more.')).toBeVisible()
  await expect(main.getByRole('table', { name: 'What stands there now, and after a yes' })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${theirs.id}`)
  await expect(main.getByText('What stands there now was read with the access of a person', { exact: false })).toBeVisible()
  await fits(page)
})

test('two of our own agents set it in turns: whoever is asked reads which two, and comes to their runs', async ({ context, bench }) => {
  const role = `limits-${crypto.randomUUID().slice(0, 8)}`
  const limit = { role, caseKey: 'C-2042', title: 'Set the credit limit of C-2042', input: { customer: 'C-2042', credit_limit: '10000.00' }, amount: null, limits: [], agent: 'limits', askedBy: 'changed-back-check', because: null }
  const before = await bench.tell('ask', { ...limit, caseKey: 'C-2000' })
  const ours = { runId: before.run, isSame: true, package: 'helpdesk', kind: 'workflow', id: 'limits', title: 'Credit limits for customers who order a lot' }
  const theirs = { runId: 'run-not-here', isSame: false, package: 'collections', kind: 'agent', id: 'late-payers', title: 'Late payers', within: 'Reminders' }
  const by = [{ ...theirs, at: '2026-12-16T01:10:00.000Z' }, { ...ours, at: '2026-12-15T01:02:00.000Z' }, { ...theirs, at: '2026-12-14T01:10:00.000Z', isAgreed: true }, { ...ours, at: '2026-12-13T01:02:00.000Z' }]
  const back = { attemptId: 'done-before', runId: before.run, at: '2026-12-15T01:02:00.000Z', about: 'value', fields: [{ field: 'credit_limit', now: '5000.00', wanted: '10000.00' }] }
  const asked = await bench.tell('ask', { ...limit, putsBack: { ...back, inTurns: { times: 2, by } } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', 'operator', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('Your agents set this differently', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText(/^The agent “Late payers” in the workflow “Reminders” has set something else here on 16 Dec 2026, .+\. In the last seven days it went to and fro 2 times\. A yes sets it back once more\./)).toBeVisible()
  await expect(main.getByRole('table', { name: 'What stands there now, and after a yes' }).getByRole('row').nth(1)).toContainText('5000.00')
  const turns = main.getByRole('list', { name: 'Who has set it, the newest first' }).getByRole('listitem')
  await expect(turns).toHaveCount(4)
  await expect(turns.nth(0)).toContainText('The agent “Late payers” in the workflow “Reminders” (collections), to something else')
  await expect(turns.nth(1)).toContainText('The workflow “Credit limits for customers who order a lot” (helpdesk), to what is asked for here')
  await expect(turns.nth(2)).toContainText('after somebody had said yes')
  // a run that is not here, or not theirs to open, has no link
  await expect(turns.nth(0).getByRole('link')).toHaveCount(0)
  await expect(main.getByText('nobody is asked about this one again for 30 days', { exact: false })).toBeVisible()
  const no = main.getByRole('button', { name: 'No, with a reason' })
  expect((await title.boundingBox())!.y).toBeLessThan((await no.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Ihre Agenten setzen das unterschiedlich', { exact: true })).toBeVisible()
  await expect(main.getByText('nach der Zustimmung eines Menschen', { exact: false })).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await turns.nth(1).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`/runs/${before.run}$`))
})
