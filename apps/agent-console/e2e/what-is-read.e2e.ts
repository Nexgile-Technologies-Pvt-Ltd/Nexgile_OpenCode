/** An approver rests a yes on what the page says (#1612): what is different looks different, and an amount and a time are read as they are meant. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

const newRole = () => `lead-${Math.random().toString(36).slice(2, 10)}`
const main = (page: Page) => page.getByRole('main')
const euro = (value: string) => ({ value, currency: 'EUR' })
const place = (bench: Bench, id: string) => `${bench.address}/areas/finance/inbox/${id}`

/** The example "refund" with more fields: two accounts of one title, a weight, a moment, a note and the lines of an invoice. */
const FIELDS = {
  change: {
    'ontology/actions/book-refund.yaml': [
      '    amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" }\n',
      `    amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" }
    from: { type: string, title: Account }
    to: { type: string, title: Account }
    weight: { type: string, format: decimal, title: Weight }
    at: { type: string, format: date-time, title: Picked up }
    note: { type: string, title: Note }
    tags: { type: array, items: { type: string }, title: Tags }
    lines: { type: array, title: Lines, items: { type: object, properties: { price: { type: string, format: decimal, currency_field: in, title: Price }, in: { type: string }, text: { type: string } }, required: [price, in] } }
`,
    ],
  },
}

async function open(bench: Bench, context: BrowserContext, role: string, id: string): Promise<Page> {
  await bench.signInAs(context, 'Mia', { finance: [role, 'approver'] })
  const page = await context.newPage()
  await page.goto(place(bench, id))
  return page
}
/** What stands beside a name in the values of the request. */
const valueOf = (page: Page, name: string) => main(page).locator('dl > div', { has: page.getByRole('term').filter({ hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) }).first().getByRole('definition')

test('in German and in Tokyo: an amount, a moment, two accounts, what nobody sees, and nothing', async ({ browser, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('ask', {
    role, isOfRefund: FIELDS, amount: null,
    input: {
      invoiceId: 'INV-1 ', amount: '1250.5', from: 'p\u0430ypal', to: 'IN\u3164V\u202e', weight: '1.250', at: '2026-12-25T23:30:00Z', note: '', tags: [],
      lines: [{ price: '2.500', in: 'KWD', text: '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 👨\u200d👩\u200d👧' }, { price: '3', in: 'JPY', text: 'zwei\nZeilen\n' }],
    },
  })
  const context = await browser.newContext({ locale: 'de-DE', timezoneId: 'Asia/Tokyo', viewport: { width: 320, height: 640 } })
  const page = await open(bench, context, role, id)
  await expect(valueOf(page, 'amount')).toHaveText(/^1\.250,50\sEUR$/)
  await expect(valueOf(page, 'Weight')).toHaveText('1,250')
  await expect(valueOf(page, 'Lines › 1 › Price')).toHaveText(/^2,500\sKWD$/)
  await expect(valueOf(page, 'Lines › 2 › Price')).toHaveText(/^3\sJPY$/)
  await expect(valueOf(page, 'Picked up')).toHaveText(/^26\. Dez\. 2026, 08:30.* \(2026-12-25T23:30:00Z\)$/)
  await expect(valueOf(page, 'Account (from)')).toHaveText('p\u0430ypalBuchstaben eines anderen Alphabets, die wie lateinische aussehen: \u0430 (U+0430)')
  await expect(valueOf(page, 'Account (to)')).toHaveText('IN[U+3164]V[U+202E]')
  await expect(valueOf(page, 'Account (to)').getByRole('img')).toHaveCount(2)
  await expect(valueOf(page, 'Account (to)').getByRole('img').first()).toHaveAccessibleName('ein Zeichen, das niemand sieht, U+3164')
  await expect(valueOf(page, 'invoiceId').getByRole('img', { name: 'Leerzeichen' })).toHaveText('␣')
  await expect(valueOf(page, 'Lines › 2 › text').getByRole('img', { name: 'Zeilenumbruch' })).toHaveCount(1)
  // a name in Persian and a family have no mark
  await expect(valueOf(page, 'Lines › 1 › text')).toHaveText('\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 👨\u200d👩\u200d👧')
  await expect(valueOf(page, 'Lines › 1 › text').getByRole('img')).toHaveCount(0)
  await expect(valueOf(page, 'Note')).toHaveText('ein leerer Text')
  await expect(valueOf(page, 'Tags')).toHaveText('eine leere Liste')
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectAccessible(page)
  await context.close()
})

test('a no with other values: a German writes a comma, and what can be read in two ways is asked again', async ({ browser, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('ask', { role, isOfRefund: FIELDS, amount: null, input: { invoiceId: 'INV-1', amount: '1250.5', from: 'a', to: 'b', weight: '1.250' } })
  const context = await browser.newContext({ locale: 'de-DE' })
  const page = await open(bench, context, role, id)
  await main(page).getByRole('button', { name: 'Nein, mit Begründung' }).click()
  await main(page).getByText('Sagen, was Sie stattdessen möchten').click()
  const amount = main(page).getByRole('textbox', { name: 'amount' })
  await expect(amount).toHaveValue('1250,5')
  await main(page).getByRole('textbox', { name: /Begründung|Warum/ }).first().fill('Zu viel.')
  await settled(page)
  const no = main(page).getByRole('button', { name: 'Ablehnen' })
  await amount.fill('1.250')
  await no.click()
  await expect(amount).toHaveAttribute('aria-invalid', 'true')
  await amount.fill('800,25')
  await no.click()
  await expect(saidIn(main(page)).first()).toBeVisible()
  const said = (await (await page.request.get(`${bench.address}/api/v1/areas/finance/approvals/${id}`)).json()) as { state: string; decisions: Array<{ wanted: unknown }> }
  // what was not touched is as before, although it stands there with a comma
  expect(said).toMatchObject({ state: 'refused', decisions: [{ wanted: { invoiceId: 'INV-1', amount: '800.25', from: 'a', to: 'b', weight: '1.250' } }] })
  await context.close()
})

test('several at once: each line says how many differences it leaves out, and below it stands every value', async ({ context, bench }) => {
  const role = newRole()
  const long = 'The same words for both of them, which nobody reads to the end, because they are long and always the same. '.repeat(2)
  const asked: Array<{ id: string }> = []
  for (const n of [1, 2])
    asked.push(await bench.tell('ask', {
      role, isOfRefund: FIELDS, caseKey: `SMALL-${n}`, hours: 20 + n, amount: euro(`${n}.10`), together: 'Refunds below 25 EUR are alike.',
      input: { invoiceId: `INV-${n}`, amount: `${n}.10`, from: 'x', to: `DE-${n}`, weight: `${n}`, at: `2026-12-2${n}T09:00:00Z`, note: `${long}${n}`, tags: ['x'], lines: [{ price: `${n}.00`, in: 'EUR' }, { price: `${n}.50`, in: 'EUR' }] },
    }))
  const page = await open(bench, context, role, asked[0]!.id)
  const second = page.getByRole('region', { name: 'Others like this one' }).getByRole('listitem').filter({ hasText: 'SMALL-2' })
  await expect(second).toContainText(/invoiceId: INV-2 · amount: EUR\s2\.10 · Account \(to\): DE-2 · Weight: 2 · Picked up: 22 Dec 2026, .* \(2026-12-22T09:00:00Z\) · Note: The same words/)
  await expect(second).toContainText('2 more values are different. A text is longer than it stands here.')
  await expect(second.getByRole('definition')).toHaveCount(0)
  await second.getByText('All values').click()
  await expect(second.getByRole('definition')).toHaveText(['INV-2', /^EUR\s2\.10$/, 'x', 'DE-2', '2', /^22 Dec 2026/, `${long}2`, 'x', /^EUR\s2\.00$/, 'EUR', /^EUR\s2\.50$/, 'EUR'])
  await expect(second.getByRole('term').last()).toHaveText('Lines › 2 › in')
  // to read them is not to say yes to them
  await expect(second.getByRole('checkbox')).not.toBeChecked()
  await expectAccessible(page)
})

test('what is different from the request before has the number that its line has in the request, and says when there is more', async ({ context, bench }) => {
  const role = newRole()
  const lines = (price: string, count = 2) => Array.from({ length: count }, (_, n) => ({ id: `L-${n + 1}`, price: n === 0 ? '5.00' : price }))
  const old = await bench.tell('ask', { role, input: { lines: lines('12.00') } })
  const page = await open(bench, context, role, old.id)
  const mia = await page.evaluate(async () => ((await (await fetch('/api/v1/me')).json()) as { id?: string; person?: { id: string } }))
  await bench.tell('decide', { approval: old.id, person: mia.person?.id ?? mia.id, answer: 'no', reason: 'Too much.' })
  const next = await bench.tell('ask', { role, run: old.run, requestKey: 'book', input: { lines: lines('9.00') } })
  await page.goto(place(bench, next.id))
  const changes = page.getByRole('region', { name: 'What is different from the last request' })
  await expect(changes.getByRole('listitem')).toHaveCount(1)
  await expect(changes.getByRole('listitem')).toHaveText(/^lines › 2 › price.*12\.00.*9\.00$/s)
  await expect(valueOf(page, 'lines › 2 › price')).toHaveText('9.00')

  await bench.tell('decide', { approval: next.id, person: mia.person?.id ?? mia.id, answer: 'no', reason: 'All of them.' })
  const many = await bench.tell('ask', { role, run: old.run, requestKey: 'book', input: Object.fromEntries(Array.from({ length: 60 }, (_, n) => [`field_${n}`, 'new'])) })
  await page.goto(place(bench, many.id))
  await expect(changes.getByRole('listitem')).toHaveCount(50)
  await expect(changes.getByText('There are more differences than these. The whole request stands above.')).toBeVisible()
})
