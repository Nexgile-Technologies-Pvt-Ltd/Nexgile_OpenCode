/** An operator finds what agents remember in their own words: by the meaning, by the words, or by the number of a customer (#2081). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'

const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const field = (page: Page) => page.getByLabel('In your own words, or the number of a customer')
const row = (page: Page, text: string) => main(page).getByRole('row').filter({ hasText: text })
const search = async (page: Page, words: string): Promise<void> => {
  await field(page).fill(words)
  await field(page).press('Enter')
  await expect(page).toHaveURL(/search=/)
}

async function open(bench: Bench, context: BrowserContext, { area = 'folklore', roles = ['operator'], query = {} }: { area?: string; roles?: string[]; query?: Record<string, string> } = {}): Promise<Page> {
  await bench.signInAs(context, 'Olga', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/memory?${new URLSearchParams(query).toString()}`)
  return page
}
/** What an agent of its own remembers, so that each test looks for its own entries. The model has read it when this is over. */
async function remembered(bench: Bench, context: BrowserContext, agent: string, texts: Record<string, string[]>, area = 'folklore'): Promise<Record<string, { id: string; run: string }>> {
  const all: Record<string, { id: string; run: string }> = {}
  for (const [value, those] of Object.entries(texts)) all[value] = (await bench.tell('remembered', { area, agent, value, texts: those })) as { id: string; run: string }
  if (area === 'annals') return all
  await bench.signInAs(context, 'Olga', { [area]: ['operator'] })
  await expect.poll(async () => (await (await context.request.get(`${bench.address}/api/v1/areas/${area}/memory-found?search=delivery&agent=${agent}`)).json()).without, { timeout: 30_000 }).toBeNull()
  return all
}

test('an operator asks in their own words and finds entries that say it in others, with the keyboard alone, and goes to the memory and the case', async ({ context, bench }) => {
  const [agent, ada, ben] = [unique('finder'), unique('C'), unique('C')]
  const all = await remembered(bench, context, agent, { [ada]: ['Erstattung immer auf das Konto.', 'Is on holiday in August.'], [ben]: ['Wants a refund as a credit note.', 'Asks about each reimburse letter twice.'] })
  const page = await open(bench, context, { query: { agent: `refund/${agent}` } })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect(main(page).getByRole('listitem').first()).toBeVisible()
  await field(page).focus()
  await page.keyboard.type('refund')
  await page.keyboard.press('Enter')
  const table = main(page).getByRole('table', { name: 'Entries that fit, the best one first' })
  await expect(table.getByRole('row')).toHaveCount(4)
  await expect(row(page, 'Wants a refund as a credit note.')).toContainText(/By meaning [01]\.\d\d, by words/)
  await expect(row(page, 'Erstattung immer auf das Konto.')).toContainText(/By meaning [01]\.\d\d(?!, by words)/)
  await expect(row(page, 'Is on holiday in August.')).toHaveCount(0)
  await expect(field(page)).toHaveValue('refund')
  await expect(page.getByLabel('Agent')).toHaveValue(`refund/${agent}`)
  await expect(main(page).getByText('Only words were compared')).toHaveCount(0)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await expect(row(page, 'Erstattung immer auf das Konto.').getByRole('link', { name: /, / })).toHaveAttribute('href', new RegExp(`/areas/folklore/runs/${all[ada]!.run}$`))
  await row(page, 'Erstattung immer auf das Konto.').getByRole('link', { name: `customer_id ${ada}` }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/folklore/memory/${all[ada]!.id}$`))
  await expect(main(page)).toContainText('Is on holiday in August.')
  // the way back leads to what was found
  await page.goBack()
  await expect(table.getByRole('row')).toHaveCount(4)

  // a number is looked for by its letters, and nobody hears of a model
  await search(page, ada)
  await expect(main(page).getByRole('region', { name: `Memories about “${ada}”` }).getByRole('listitem')).toHaveCount(1)
  await expect(main(page).getByText('Only words were compared')).toHaveCount(0)
  await search(page, 'Kaffeemaschine')
  await expect(main(page)).toContainText('Nothing that agents remember fits this search.')
  await expectAccessible(page)
})

test('without a model, or with one that is away, words alone are compared and the page says so', async ({ context, bench }) => {
  const [agent, other] = [unique('finder'), unique('finder')]
  await remembered(bench, context, agent, { [unique('C')]: ['Wants a refund as a credit note.', 'Erstattung immer auf das Konto.'] })
  await remembered(bench, context, other, { [unique('C')]: ['Wants a refund as a credit note.', 'Erstattung immer auf das Konto.'] }, 'annals')
  const page = await open(bench, context, { area: 'annals', query: { agent: `refund/${other}`, search: 'refund' } })
  await expect(main(page)).toContainText('Only words were compared. The settings of this area name no model for the search by meaning.')
  await expect(row(page, 'Wants a refund as a credit note.')).toContainText('By words')
  await expect(row(page, 'Erstattung immer auf das Konto.')).toHaveCount(0)

  await bench.tell('holdMeaning', { isHeld: true })
  try {
    // a question that nobody has asked yet, because the vector of an earlier one is still there
    const later = await open(bench, context, { query: { agent: `refund/${agent}`, search: `refund ${agent.slice(-4)}` } })
    await expect(main(later)).toContainText(/Only words were compared\. The model for the search by meaning (does not answer at the moment|did not answer in time)/)
    await expect(row(later, 'Wants a refund as a credit note.')).toContainText('By words')
    await expectAccessible(later)
  } finally {
    await bench.tell('holdMeaning', { isHeld: false })
  }
})

test('a slow answer and a failure: the page says it, what was typed is still there, and the way on is one press', async ({ context, bench }) => {
  const agent = unique('finder')
  await remembered(bench, context, agent, { [unique('C')]: ['Wants a refund as a credit note.'] })
  const page = await open(bench, context, { query: { agent: `refund/${agent}` } })
  const found = '**/api/v1/areas/folklore/memory-found?**'
  let go: () => void = () => {}
  await page.route(found, async (route) => { await new Promise<void>((done) => (go = done)); await route.continue() })
  await search(page, 'reimbursement')
  await expect(main(page)).toContainText('Loading')
  await expect(field(page)).toHaveValue('reimbursement')
  go()
  await expect(row(page, 'Wants a refund as a credit note.')).toBeVisible()
  await page.unroute(found)

  await page.route(found, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r-1"}}' }))
  await search(page, 'reimburse')
  const again = main(page).getByRole('button', { name: 'Try again' })
  await expect(again).toBeVisible()
  await expect(field(page)).toHaveValue('reimburse')
  await page.unroute(found)
  await again.click()
  await expect(row(page, 'Wants a refund as a credit note.')).toBeVisible()
})

test('strange texts break nothing on a phone, a sentence in German is not cut, and an auditor finds the same', async ({ context, bench }) => {
  const agent = unique('finder')
  const value = `<b>${'W'.repeat(120)}</b>-ä🧾\u0627\u0628\u062C-${agent}`
  await remembered(bench, context, agent, { [value]: [`refund <script>alert(1)</script> \u0627\u0628\u062C ${'W'.repeat(1_400)}`, '退款请退到银行账户 refund.'] })
  const page = await open(bench, context, { roles: ['auditor'], query: { agent: `refund/${agent}`, search: 'Erstattung' } })
  page.on('dialog', () => expect('a script of the text').toBe('never run'))
  await expect(row(page, '退款请退到银行账户')).toBeVisible()
  await expect(row(page, '<script>alert(1)</script>')).toBeVisible()
  for (const width of [1440, 1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    // the frame around the table would cut off what is wider, and nobody could reach it
    expect(await main(page).getByRole('table').evaluate((table) => Math.floor(table.getBoundingClientRect().width) - table.parentElement!.clientWidth), `${width}`).toBeLessThanOrEqual(0)
  }
  await expectAccessible(page)
  await page.getByLabel('Language').selectOption({ label: 'Deutsch' })
  await expect(row(page, '退款请退到银行账户')).toContainText(/Nach Bedeutung [01],\d\d/)
  await fits(page)
  const cut = await main(page).evaluate((root) => [...root.querySelectorAll<HTMLElement>('p, h1, h2, button, a, th')].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'hidden').map((el) => el.textContent))
  expect(cut).toEqual([])
})

test('with a thousand entries what fits is there within a second', async ({ context, bench }) => {
  test.setTimeout(120_000)
  await remembered(bench, context, 'letter-reader', Object.fromEntries(Array.from({ length: 5 }, (_, n) => [`C-${n}`, Array.from({ length: 200 }, (_, at) => `${['Refund', 'Holiday', 'Outage', 'Price', 'Delivery'][at % 5]} number ${n}.${at}`)])), 'legends')
  const page = await open(bench, context, { area: 'legends', query: { search: 'Erstattung' } })
  const rows = main(page).getByRole('row')
  await expect(rows.nth(1)).toContainText('By meaning')
  await expect(main(page)).toContainText('Other entries fit, too. More words bring the right ones to the top.')
  const times: number[] = []
  for (let n = 0; n < 20; n++) {
    const from = Date.now()
    await page.goto(`${bench.address}/areas/legends/memory?search=${encodeURIComponent(`Kosten Versand ${n}`)}`)
    await expect(rows.nth(1)).toBeVisible()
    times.push(Date.now() - from)
  }
  times.sort((a, b) => a - b)
  console.log(`a search in 1,000 entries: half in ${times[9]} ms, 95 of 100 in ${times[18]} ms`)
  expect(times[18]!).toBeLessThan(1_000)
})
