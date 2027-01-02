/**
 * A yes that nobody has read (#2215). Mia has said yes to ten refunds of some euros, and the next one is for 12,000: the page, the list and the card in a conversation
 * say so, and it is none of the "others like this one" that somebody ticks off together.
 */
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { invoice, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const TOGETHER = 'Refunds are alike.'
const euro = (value: string) => ({ value, currency: 'EUR' })
const refund = (role: string, number: string, value: string) => ({
  role, caseKey: number, hours: 30, title: `Pay back ${number}`, input: { invoice_id: number, amount: value, currency: 'EUR' }, amount: euro(value), limits: [], together: TOGETHER,
})

/** Ten of them, each with the yes of Ben. */
async function tenBefore(bench: Bench, role: string): Promise<void> {
  const { id: ben } = await bench.tell('person', { name: 'Ben', roles: { [AREA]: ['approver', role] } })
  for (const [at, value] of ['40.00', '48.00', '900.00', '12.50', '48.00', '30.00', '48.00', '61.00', '48.00', '52.00'].entries()) {
    const { id } = await bench.tell('ask', refund(role, `OLD-${at + 1}`, value))
    await bench.tell('decide', { approval: id, person: ben, answer: 'yes' })
  }
}

test('a request far above the ten before it says so, in the list and on its page, and waits alone', async ({ context, bench }) => {
  const role = `refunds-${crypto.randomUUID().slice(0, 8)}`
  await tenBefore(bench, role)
  const usual = await bench.tell('ask', refund(role, 'INV-1', '55.00'))
  const other = await bench.tell('ask', refund(role, 'INV-2', '41.00'))
  const far = await bench.tell('ask', refund(role, 'INV-3', '12000.00'))
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')

  await page.goto(`${bench.address}/areas/${AREA}/inbox`)
  const line = (number: string) => main.getByRole('listitem').filter({ hasText: number })
  await expect(line('INV-3')).toContainText('Far above the ones before')
  await expect(line('INV-1')).not.toContainText('Far above')
  await expectAccessible(page)

  await line('INV-3').getByRole('link').click()
  await expect(main.getByText('Far above the ones before')).toBeVisible()
  await expect(main.getByText(/^Since .+, people said yes to 10 like it\. The highest was EUR\s900\.00, and half were EUR\s48\.00 or less\.$/)).toBeVisible()
  // nobody ticks it off with the others
  await expect(main.getByRole('button', { name: 'Pay back INV-3: EUR 12,000.00' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Others like this one' })).toHaveCount(0)
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText(/^Seit dem .+ wurde 10 solchen Anfragen zugestimmt\. Die höchste war 900,00\sEUR, und die Hälfte lag bei 48,00\sEUR oder weniger\.$/)).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  await page.goto(`${bench.address}/areas/${AREA}/inbox/${usual.id}`)
  const others = page.getByRole('region', { name: 'Others like this one' })
  await expect(others.getByRole('checkbox')).toHaveCount(2)
  await expect(others.getByRole('checkbox', { name: 'INV-2' })).toBeVisible()
  await expect(main.getByText('Far above the ones before')).toHaveCount(0)
  // one that is sent all the same, by a page that is older, is not taken with the others
  const answer = await page.request.post(`${bench.address}/api/v1/areas/${AREA}/approvals/decide-together`, { data: { approvals: [usual.id, far.id, other.id], answer: 'yes' }, headers: { origin: new URL(bench.address).origin } })
  expect((await answer.json()).results.map(({ outcome }: { outcome: string }) => outcome)).toEqual(['taken', 'not_together', 'taken'])
})

test('the card in a conversation says it too, above the buttons', async ({ bench, context }) => {
  // ten requests of a conversation take long, so the answer about this one has it from here
  await context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    const view = await response.json()
    await route.fulfill({ response, json: { ...view, farAbove: [{ what: 'people', before: 1000, highest: '1200', half: '3', since: '2026-10-04T10:00:00.000Z' }, { what: 'currency', before: 212, highest: 'USD, CHF', half: null, since: '2026-10-04T10:00:00.000Z' }] } })
  })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.07 back for ${number}.`, { invoices: { [number]: '48.07' } })
  const mine = card('Book a refund: EUR 48.07')
  await expect(mine.getByText('To far more people than before')).toBeVisible()
  await expect(mine.getByText('Since 4 Oct 2026, people said yes to 1,000 like it. The largest went to 1,200, and half to 3 or fewer.')).toBeVisible()
  await expect(mine.getByText('The first one in EUR')).toBeVisible()
  await expect(mine.getByText('Since 4 Oct 2026, people said yes to 212 like it, in USD, CHF.')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await mine.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(mine).toContainText('Mia said yes.')
  await expect(mine.getByText('To far more people than before')).toHaveCount(0)
})

test('which rule asks too often stands on a page of its own, with what a limit would take away, and without a name', async ({ browser, context, bench }) => {
  const area = 'envoy'
  const role = `refunds-${crypto.randomUUID().slice(0, 8)}`
  const { id: ben } = await bench.tell('person', { name: 'Ben Brandt', roles: { [area]: ['approver', role] } })
  const rule = `action:refund-${role}`
  const values = [...Array.from({ length: 12 }, (_, at) => `${10 + at}.00`), ...Array.from({ length: 7 }, (_, at) => `${30 + at}.50`), '400.00', '12000.00']
  for (const [at, value] of values.entries()) {
    const { id } = await bench.tell('ask', { ...refund(role, `OLD-${at + 1}`, value), area, askedBy: rule })
    await bench.tell('decide', { area, approval: id, person: ben, answer: value === '12000.00' ? 'no' : 'yes', ...(value === '12000.00' && { reason: 'Too much.' }) })
  }
  await bench.signInAs(context, 'Otto Operator', { [area]: ['operator'] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${area}/inbox`)
  await main.getByRole('link', { name: 'Which rules ask people most' }).click()
  await expect(main.getByRole('heading', { level: 1, name: 'Which rules ask people most' })).toBeVisible()
  const one = main.getByRole('region', { name: `refund-${role}` })
  await expect(one).toContainText('Asked 21 times: 20 × yes, 1 × no.')
  await expect(one).toContainText(/Up to EUR\s50\.00, nobody has said no to any of 19\. If the rule asked only above that, 2 of 21 would be left for people\./)
  await expect(one.getByRole('row')).toHaveText([/If nobody were asked up to/, /EUR\s20\.00.*11 of 21.*0/, /EUR\s50\.00.*19 of 21.*0/, /EUR\s20,000\.00.*all 21.*1/])
  await expect(main).not.toContainText('Ben')
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await main.getByRole('navigation', { name: 'Time' }).getByRole('link', { name: 'The last 30 days' }).click()
  await expect(page).toHaveURL(/inbox\/asked-often\?days=30$/)
  await expect(one).toContainText('Asked 21 times')
  await page.getByLabel('Language').selectOption('de')
  await expect(one).toContainText('21-mal gefragt: 20 × Ja, 1 × Nein.')
  await expectAccessible(page)
  await fits(page)

  // whoever only decides is not led there
  const theirs = await browser.newContext()
  await bench.signInAs(theirs, 'Mia Meyer', { [area]: ['approver', role] })
  const hers = await theirs.newPage()
  await hers.goto(`${bench.address}/areas/${area}/inbox`)
  await expect(hers.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
  await expect(hers.getByRole('link', { name: 'Which rules ask people most' })).toHaveCount(0)
  expect((await hers.request.get(`${bench.address}/api/v1/areas/${area}/asked-often`)).status()).toBe(403)
  await theirs.close()
})

test('whoever says yes to ten in a row without the time to read them hears it, once, and nothing of it leaves the page', async ({ context, bench }) => {
  const role = `refunds-${crypto.randomUUID().slice(0, 8)}`
  for (let at = 1; at <= 12; at++) await bench.tell('ask', { ...refund(role, `FAST-${at}`, `${20 + at}.00`), together: null })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  const told = main.getByText('Ten times yes, each within three seconds')
  const sent: string[] = []
  page.on('request', (request) => void sent.push(`${request.url()} ${request.postData() ?? ''}`))
  await page.goto(`${bench.address}/areas/${AREA}/inbox`)
  await main.getByRole('link', { name: /Pay back FAST-/ }).first().click()
  const yes = main.getByRole('button', { name: /^Pay back FAST-\d+: EUR/ })
  const press = async (): Promise<void> => {
    const name = (await yes.textContent())!
    // a press in the first moment is the second one of a double click
    await page.waitForTimeout(750)
    await yes.click()
    await expect(main.getByText(`You said yes to “${name}”. This is the next one.`)).toBeVisible()
  }
  for (let at = 1; at <= 9; at++) await press()
  await expect(told).toHaveCount(0)
  await press()
  await expect(told).toBeVisible()
  await expect(main.getByText('Only this page knows it. It is stored nowhere, and nobody else is told.')).toBeVisible()
  await expect(main.getByRole('link', { name: 'Which rules ask people most' })).toHaveCount(0)
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/fast|pace/i)
  expect(sent.filter((one) => one.includes('/decide')).map((one) => one.slice(one.indexOf(' ') + 1))).toEqual(Array.from({ length: 10 }, () => '{"answer":"yes","mayTakeBack":true}'))
  // the next one is an ordinary one again
  await press()
  await expect(told).toHaveCount(0)
})
