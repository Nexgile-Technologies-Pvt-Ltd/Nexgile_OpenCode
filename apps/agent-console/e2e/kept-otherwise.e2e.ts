/**
 * A business system says "done", and something else stands there than what was sent (#2215): whoever says yes sees where a text will end, whoever looks at the result sees both values
 * beside each other, and operators see over all runs which field of which system it is, and what to change.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const NOTE = 'The customer pays late since autumn, please call before each delivery and never leave parcels at the door.'

test('whoever says yes sees what of the text will be missing, and what else the system changes', async ({ context, bench }) => {
  const role = `notes-${crypto.randomUUID().slice(0, 8)}`
  const note = { role, caseKey: 'C-2042', title: 'Write a note on C-2042', input: { note: NOTE, due: '2027-01-15', total: '1250.50' }, amount: null, limits: [], agent: 'notes', askedBy: 'rule:notes', because: null }
  const seen = { times: 3, lastAt: '2026-12-14T09:12:00.000Z' }
  const cut = await bench.tell('ask', { ...note, keepsOtherwise: [{ field: 'note', how: 'cut', by: 40, ...seen }] })
  const more = await bench.tell('ask', { ...note, caseKey: 'C-2043', keepsOtherwise: [{ field: 'note', how: 'cut', by: 40, ...seen }, { field: 'due', how: 'day', by: -1, ...seen }, { field: 'total', how: 'larger', by: 100, ...seen }] })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${cut.id}`)
  const title = main.getByText('The system keeps something else than stands here', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText(/^It showed with this action before, the last time on 14 Dec 2026, .+, and it would be the same with this request\.$/)).toBeVisible()
  await expect(main.getByText('note: Only the first 40 characters', { exact: false })).toBeVisible()
  await expect(main.getByRole('blockquote').getByText('call before each delivery and never leave parcels at the door.', { exact: false })).toBeVisible()
  await expect(main.getByText('When nothing of it may be missing, say no and write why', { exact: false })).toBeVisible()
  const no = main.getByRole('button', { name: 'No, with a reason' })
  expect((await title.boundingBox())!.y).toBeLessThan((await no.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${more.id}`)
  await expect(main.getByText('due: The day before')).toBeVisible()
  await expect(main.getByText('total: 100 times as much')).toBeVisible()
  await expect(main.getByText('After a yes, look in the system what stands there.', { exact: false })).toBeVisible()
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Das System behält etwas anderes, als hier steht', { exact: true })).toBeVisible()
  await expect(main.getByText('total: Das 100-Fache')).toBeVisible()
  await fits(page)
})

test('an operator comes from the problems to the field, sees what was sent and what stands there, and says that it is put right', async ({ context, bench }) => {
  const field = `note_${crypto.randomUUID().slice(0, 8)}`
  const at = { package: 'refunds', connection: 'ledgerly', whole: [] }
  const { id } = await bench.tell('unknown', { caseKey: 'C-3042', input: { [field]: NOTE, amount: '1250.50' }, kept: { ...at, fields: [{ field, how: 'cut', by: 40, isForPerson: false, now: NOTE.slice(0, 40) }, { field: 'amount', how: 'larger', by: 100, isForPerson: true, now: '125050.00' }] } })
  await bench.signInAs(context, 'Otto Ortmann', { [AREA]: ['operator'] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/problems`)
  await main.getByRole('link', { name: 'See which ones, and what to change' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'What systems keep otherwise' })).toBeVisible()
  const line = main.getByRole('listitem').filter({ hasText: field })
  await expect(line.getByText('Only the first 40 characters')).toBeVisible()
  await expect(line.getByText('Write maxLength: 40 at this field in the package', { exact: false })).toBeVisible()
  await expect(line.getByText('Seen once, on', { exact: false })).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)

  // the last one: both values, and that the amount is a matter for a person
  await line.getByRole('link', { name: 'Look at the last one' }).click()
  await expect(page).toHaveURL(new RegExp(`/inbox/unknown/${id}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'What “book-refund” has left in the system' })).toBeVisible()
  await expect(main.getByText('It was done, and something else stands there', { exact: true })).toBeVisible()
  const table = main.getByRole('table', { name: 'What stands there instead' })
  const row = table.getByRole('row').filter({ hasText: 'amount' })
  await expect(row.getByText('1250.50', { exact: true })).toBeVisible()
  await expect(row.getByText('125050.00', { exact: true })).toBeVisible()
  await expect(row.getByText('100 times as much')).toBeVisible()
  await expect(table.getByRole('row').filter({ hasText: field }).getByText(NOTE.slice(0, 40), { exact: true })).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expectAccessible(page)
  // a button that has just moved takes no press
  await settled(page)
  await main.getByRole('button', { name: 'I have taken note' }).click()
  await expect(main.getByText('Somebody has taken note of it.')).toBeVisible()

  await page.goto(`${bench.address}/areas/${AREA}/problems/kept`)
  await expect(line).toBeVisible()
  await settled(page)
  await line.getByRole('button', { name: 'It is put right' }).click()
  await expect(line.getByText(/^Otto Ortmann said on .+ that it is put right\.$/)).toBeVisible()
  await expect(line.getByRole('button')).toHaveCount(0)
  await page.getByLabel('Language').selectOption('de')
  await expect(page.getByRole('heading', { level: 1, name: 'Was Systeme anders behalten' })).toBeVisible()
  await fits(page)
})
