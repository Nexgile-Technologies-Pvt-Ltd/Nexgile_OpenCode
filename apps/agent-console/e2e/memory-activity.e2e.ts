/** What was done with the memory of an area lately (REM-3, #2167): the numbers for a day, a week and a month, by agent, and the list of the last calls with the reason and the entries. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { seen } from './support/opens-in.ts'

const AREA = 'logbook-room'
const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const numbers = (page: Page) => main(page).getByRole('list', { name: 'Choose what the chart shows' })
const shown = (page: Page) => numbers(page).getByRole('listitem')
const chart = (page: Page) => main(page).getByRole('img')
const calls = (page: Page) => main(page).getByRole('table', { name: 'Last calls' }).locator('tbody').getByRole('row')

async function open(bench: Bench, context: BrowserContext, { path = 'memory/activity', area = AREA, roles = ['operator'], name = 'Olga' }: { path?: string; area?: string; roles?: string[]; name?: string } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}

test.beforeEach(({ bench }) => bench.tell('callsForgotten'))

test('an operator sees what was done in numbers and in the chart, for a day, a week and a month, and with the keyboard alone', async ({ context, bench }) => {
  await bench.tell('calledBefore', { rows: [
    { did: 'read', times: 3 }, { did: 'read', hoursAgo: 30, times: 7 }, { did: 'read', hoursAgo: 24 * 20, times: 5 }, { did: 'kept', by: 'program', package: '', agent: '', count: 4, hoursAgo: 30 },
    { did: 'refused', why: 'full', hoursAgo: 50, count: 2 }, { did: 'deleted', by: 'runtime', why: 'over', package: '', agent: '', count: 6, hoursAgo: 24 * 25 },
  ] })
  const page = await open(bench, context, { path: 'memory' })
  await page.getByRole('link', { name: 'Activity' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/memory\/activity$/)
  await expect(shown(page)).toHaveText([/Read\s*10/, /Kept\s*4/, /Changed\s*0/, /Deleted\s*0/, /Refused\s*2/])
  await expect(chart(page)).toHaveAccessibleName(/^Read from .+ to .+: 10 together, the most, 7, on /)
  await expect(main(page).getByRole('link', { name: 'Last 7 days' })).toHaveAttribute('aria-current', 'true')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }

  await main(page).getByRole('link', { name: 'Last 30 days' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/period=month$/)
  await expect(shown(page)).toHaveText([/Read\s*15/, /Kept\s*4/, /Changed\s*0/, /Deleted\s*6/, /Refused\s*2/])
  await numbers(page).getByRole('link', { name: /^Deleted/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/show=deleted$/)
  await expect(chart(page)).toHaveAccessibleName(/^Deleted from .+: 6 together, the most, 6, on /)
  await numbers(page).getByRole('link', { name: /^Changed/ }).click()
  await expect(chart(page)).toHaveAccessibleName(/^Changed from .+: none\.$/)

  // the same without the chart, each day in a row
  await main(page).getByText('In numbers').click()
  const days = main(page).getByRole('table', { name: 'By the day, the last one first' }).locator('tbody').getByRole('row')
  await expect(days).toHaveCount(30)
  const agents = main(page).getByRole('table', { name: 'By agent' })
  await expect(agents.getByRole('row').filter({ hasText: 'refund/letter-reader' })).toHaveText(/Read: 15Kept: 0Changed: 0Deleted: 0Refused: 2$/)
  await expect(agents.getByRole('row').filter({ hasText: 'From programs' })).toHaveText(/Read: 0Kept: 4Changed: 0Deleted: 6Refused: 0$/)

  await main(page).getByRole('link', { name: 'Last 24 hours' }).click()
  await expect(shown(page).first()).toHaveText(/Read\s*3/)
  await expect(main(page).getByRole('table', { name: 'By the hour, the last one first' }).locator('tbody').getByRole('row')).toHaveCount(24)
  // back leads to the time before, and a reload keeps it
  await page.goBack()
  await expect(page).toHaveURL(/period=month&show=changed$/)
  await page.reload()
  await expect(chart(page)).toHaveAccessibleName(/^Changed from /)
  await expect(main(page).getByRole('link', { name: 'Last 30 days' })).toHaveAttribute('aria-current', 'true')
})

test('the list says who has done what in which case, why, and which entries it was about, and people look for one of them', async ({ context, bench }) => {
  const [customer, name] = [unique('C'), unique('crm')]
  const { id, run } = await bench.tell('remembered', { area: AREA, value: customer, texts: ['Prefers mail.', 'Two years of warranty.', 'Has a cat.', 'Has a dog.', '<b>Pays</b> late.'], kinds: [null, 'warranty', null, null, null] })
  const { run: looked } = await bench.tell('looked', { value: customer })
  await bench.tell('looked', { value: unique('C') })
  await bench.tell('sentByProgram', { area: AREA, name, entries: [{ owner: { customer }, text: '30 days to pay' }, { owner: { customer }, text: 'Something', kind: 'nobody-knows-it' }] })
  const page = await open(bench, context)
  await expect(calls(page)).toHaveCount(9)
  const line = (text: string | RegExp) => calls(page).filter({ hasText: text })
  await expect(line('Read 5 entries')).toContainText('refund/letter-reader')
  await expect(line('Read 5 entries').getByRole('link', { name: /^Case / })).toHaveAttribute('href', new RegExp(`/runs/${looked}$`))
  // three of them stand there, and the others come with a press
  await expect(line('Read 5 entries')).toContainText('<b>Pays</b> late.')
  await expect(line('Read 5 entries').getByRole('listitem').filter({ visible: true })).toHaveCount(3)
  await line('Read 5 entries').getByText('2 more').click()
  await expect(line('Read 5 entries').getByRole('listitem').filter({ visible: true })).toHaveCount(5)
  await expect(line('Read 5 entries').getByRole('link', { name: `customer_id ${customer}` })).toHaveAttribute('href', new RegExp(`/memory/${id}$`))
  await expect(line('Read, and found nothing')).toHaveCount(1)
  await expect(line('Kept 1 entry').filter({ hasText: `Program “${name}”` })).toContainText('30 days to pay')
  await expect(line('1 entry was refused')).toContainText('The area does not know this kind.')
  await expect(line('Kept 1 entry').filter({ hasText: 'Two years of warranty.' }).getByRole('link', { name: /^Case / })).toHaveAttribute('href', new RegExp(`/runs/${run}$`))
  await expectAccessible(page)

  await main(page).getByRole('combobox', { name: 'What was done', exact: true }).selectOption('refused')
  await main(page).getByRole('combobox', { name: 'By', exact: true }).selectOption('program')
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(page).toHaveURL(/did=refused&by=program$/)
  await expect(calls(page)).toHaveCount(1)
  await main(page).getByRole('combobox', { name: 'By', exact: true }).selectOption('person')
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(main(page)).toContainText('No call fits this search.')
  await page.goBack()
  await expect(calls(page)).toHaveCount(1)
  await expect(main(page).getByRole('combobox', { name: 'By', exact: true })).toHaveValue('program')
  // an address with words that nobody knows shows everything
  await page.goto(`${bench.address}/areas/${AREA}/memory/activity?did=eaten&by=ghost&period=year&show=all&agent=nobody`)
  await expect(calls(page)).toHaveCount(9)
})

test('an auditor sees no text of a kind that is not theirs, and nobody sees the text of what is deleted', async ({ context, bench }) => {
  const customer = unique('C')
  const { id } = await bench.tell('remembered', { area: AREA, value: customer, texts: ['Prefers mail.', 'Two years of warranty.'], kinds: [null, 'warranty'] })
  await bench.tell('looked', { value: customer })
  const page = await open(bench, context, { roles: ['auditor'], name: 'Aldo' })
  const looked = calls(page).filter({ hasText: 'Read 2 entries' })
  await expect(looked).toContainText('Prefers mail.')
  await expect(looked).toContainText('An entry of a kind that your roles do not show you.')
  await expect(main(page)).not.toContainText('warranty')

  await open(bench, context, { path: `memory/${id}` }).then(async (other) => {
    const answer = await other.request.get(`${bench.address}/api/v1/areas/${AREA}/memory/${id}`)
    expect(answer.status()).toBe(200)
    await other.close()
  })
  await bench.tell('forgotten', { area: AREA })
  await page.reload()
  await expect(calls(page).filter({ hasText: 'Read 2 entries' })).toContainText('An entry that is deleted by now.')
  await expect(main(page)).not.toContainText('Prefers mail.')
})

test('whoever does not look after the area does not see it, and neither do people of another area', async ({ context, bench }) => {
  const page = await open(bench, context, { roles: ['approver'], name: 'Anna' })
  await expect(main(page)).not.toContainText('Last calls')
  expect((await page.request.get(`${bench.address}/api/v1/areas/${AREA}/memory-calls`)).status()).toBe(403)
  await bench.signInAs(context, 'Grace', { cabinet: ['operator'] })
  expect((await page.request.get(`${bench.address}/api/v1/areas/${AREA}/memory-calls`)).status()).toBe(404)
  expect((await page.request.get(`${bench.address}/api/v1/areas/${AREA}/memory-activity`)).status()).toBe(404)
})

test('an area in which nothing was done says so, and the page fits a phone in German', async ({ browser, context, bench }) => {
  const page = await open(bench, context, { area: 'logbook-still' })
  await expect(main(page)).toContainText('Nothing was done with the memory in the last 35 days.')
  await expect(shown(page)).toHaveText([/Read\s*0/, /Kept\s*0/, /Changed\s*0/, /Deleted\s*0/, /Refused\s*0/])
  await expect(chart(page)).toHaveAccessibleName(/^Read from .+: none\.$/)

  await bench.tell('calledBefore', { rows: [{ did: 'read', times: 12 }, { did: 'refused', why: 'marked', hoursAgo: 60, count: 2 }] })
  await bench.tell('remembered', { area: AREA, value: unique('C'), texts: [`Eine sehr lange ${'Zeichenkette'.repeat(12)} ohne Leerzeichen`] })
  const german = await browser.newContext({ locale: 'de-DE' })
  const small = await open(bench, german)
  for (const width of [390, 320]) {
    await small.setViewportSize({ width, height: 844 })
    await expect(main(small)).toContainText('2 Einträge wurden abgelehnt')
    await expect(main(small)).toContainText('Es enthält einen Text, der einem Agenten Anweisungen geben will')
    await fits(small)
    await expectAccessible(small)
  }
  await german.close()
})

test('a thousand calls come in pages, each within a second', { tag: '@speed' }, async ({ context, bench }) => {
  const area = 'logbook-busy'
  await bench.tell('callsForgotten', { area })
  await bench.tell('calledBefore', { area, rows: Array.from({ length: 25 }, (_, at) => ({ hoursAgo: at * 24, times: 40, did: ['read', 'kept', 'changed', 'deleted', 'refused'][at % 5] })) })
  const page = await open(bench, context, { area, path: 'memory/activity?period=month' })
  await expect(calls(page)).toHaveCount(20)
  const took: number[] = []
  for (let round = 0; round < 20; round++) {
    const from = performance.now()
    await page.goto(`${bench.address}/areas/${area}/memory/activity?period=month&show=${round % 2 ? 'read' : 'kept'}`)
    await seen(shown(page).first().filter({ hasText: /Read\s*200/ }))
    await seen(calls(page).nth(19))
    took.push(performance.now() - from)
  }
  took.sort((one, other) => one - other)
  console.log(`activity with a thousand calls: ${Math.round(took[18]!)} ms p95`)
  expect(took[18]).toBeLessThan(1_000)
  await main(page).getByRole('button', { name: 'Go on' }).or(main(page).getByRole('navigation', { name: 'More calls' }).getByRole('button')).first().click()
  await expect(page).toHaveURL(/after=/)
  await expect(calls(page)).toHaveCount(20)
  await expect(main(page).getByRole('heading', { name: 'Last calls' })).toBeFocused()
})
