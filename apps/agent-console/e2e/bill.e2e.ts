/** Our sums beside the bills of the makers (#2215): somebody of the accounts has a bill in the other hand and looks where the two differ. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page) => page.getByRole('main')
const region = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
/** In the bill of a maker that counts in UTC. */
const today = new Date().toISOString().slice(0, 10)
const thisMonth = today.slice(0, 7)
const before = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7)
const named = (month: string, tag = 'en-GB') => new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${month}-15`))
const shownDay = (day: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.parse(day))

async function open(bench: Bench, context: BrowserContext, path = 'cost/bill', { area = 'tally', roles = ['auditor'], name = 'Ada Auditor' } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}

test('somebody lays the bills of a month beside our sums: each account in its days, with the kinds of tokens that stand on its bill, and what can differ', async ({ browser, bench }) => {
  await bench.asWritten('tally')
  const claude = { connection: 'claude', kind: 'anthropic' }
  await bench.tell('byAccount', {
    area: 'tally',
    lines: [
      { ...claude, day: `${before}-04`, model: 'claude-large', calls: 1204, tokensIn: 3_120_400, tokensCached: 20_100_000, tokensKept: 1_400_000, tokensOut: 360_210, costUsd: '33.42', callsEstimated: 3, callsUnsure: 1 },
      { ...claude, day: `${before}-05`, model: 'claude-large', calls: 2, tokensIn: 1_000, tokensOut: 50, costUsd: '0.00375' },
      { ...claude, day: `${before}-05`, model: 'claude-small', calls: 311, tokensIn: 804_000, tokensOut: 21_000, costUsd: '0.91' },
      { day: `${before}-09`, connection: 'gemini', kind: 'google-gemini', model: 'gemini-pictures', calls: 12, pictures: 14, costUsd: '0.56' },
      { day: `${before}-09`, connection: 'azure-eu', kind: 'azure-openai', model: 'our-vectors', calls: 88, tokensIn: 910_000, callsWithoutPrice: 88 },
      { day: `${before}-10`, connection: 'own', kind: 'openai-compatible', model: 'made-up', calls: 1, tokensIn: 10, tokensOut: 1, costUsd: '0.01' },
      { day: `${before}-10`, connection: 'sorts', kind: 'amazon-bedrock', model: 'cohere.rerank-v3-5:0', calls: 40, searches: 41, costUsd: '0.082' },
      { ...claude, day: `${before}-06`, model: 'claude-new', calls: 7, tokensIn: 70, tokensOut: 7, callsWithoutPrice: 7 },
      { ...claude, day: today, model: 'claude-large', calls: 5, tokensIn: 900, tokensOut: 80, costUsd: '0.0039' },
    ],
  })
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await open(bench, context, 'cost')
  // the way there from the page that they know
  await main(page).getByRole('link', { name: 'Compare with the bill of the maker' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Beside the bill of the maker')
  await expect(region(page, 'claude')).toContainText('This month is not over.')

  const month = main(page).getByLabel('Month')
  await expect(month).toHaveValue(thisMonth)
  await month.selectOption({ label: named(before) })
  await expect(page).toHaveURL(new RegExp(`\\?month=${before}$`))
  const its = region(page, 'claude')
  await expect(its).toContainText('Anthropic, api.anthropic.com')
  await expect(its).toContainText(/USD\s34\.33/)
  await expect(its).toContainText(/Calls1,524.*Tokens read3,925,470.*Tokens from the cache20,100,000.*Tokens into the cache1,400,000.*Tokens written381,267/)
  await expect(its).toContainText('The days end at midnight in UTC, as on the bill.')
  await expect(its).toContainText('The maker said no numbers for 3 calls')
  await expect(its).toContainText('1 question got no answer in time.')
  await expect(its).not.toContainText('This month is not over.')
  await expect(its).not.toContainText('Other areas ask')
  await expect(its.getByRole('listitem')).toHaveText([/^claude-largeUSD\s33\.42/, /^claude-smallUSD\s0\.91/, /^claude-newUSD\s0\.00.*7 calls without a price$/])
  await its.getByText('By day').click()
  await expect(its.getByRole('listitem').filter({ hasText: shownDay(`${before}-05`) })).toContainText(/USD\s0\.91/)

  await expect(region(page, 'gemini')).toContainText(/The days end at midnight in California.*/)
  await expect(region(page, 'gemini')).toContainText('Pictures14')
  await expect(region(page, 'azure-eu')).toContainText('88 calls have no price, so this sum is too low.')
  await expect(region(page, 'own')).toContainText('Other areas ask with the same account.')
  await expect(region(page, 'sorts')).toContainText('This area has no such connection any more.')
  await expect(region(page, 'sorts')).toContainText('Searches41')
  await expect(region(page, 'Why the bill can say something else')).toContainText(`Counted from ${shownDay(`${before}-04`)} on.`)
  await expectAccessible(page)

  const [download] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('link', { name: 'Save as CSV' }).click()])
  expect(download.suggestedFilename()).toBe(`bill-tally-${before}.csv`)
  const text = await (await import('node:fs/promises')).readFile((await download.path())!, 'utf8')
  expect(text).toContain(`${before}-04,claude,anthropic,claude-large,1204,0,3,1,3120400,20100000,1400000,360210,0,0,33.42`)

  // back is the month of before, and a month that nobody can choose says what is wrong with it
  await page.goBack()
  await expect(month).toHaveValue(thisMonth)
  await page.goto(`${bench.address}/areas/tally/cost/bill?month=rubbish`)
  await expect(month).toHaveValue(thisMonth)
  await context.close()
})

test('on a phone, in German and dark, all of it fits, and the keyboard reaches everything', async ({ browser, bench }) => {
  await bench.asWritten('plateau')
  const day = `${before}-20`
  await bench.tell('byAccount', { area: 'plateau', lines: [{ day, connection: 'own', kind: 'openai-compatible', model: `a-model-with-${'a-very-long-name-'.repeat(8)}`, tokensIn: 1_234_567_890, tokensCached: 9_876_543_210, tokensOut: 1, costUsd: '12345.678901' }] })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 }, colorScheme: 'dark' })
  const page = await open(bench, context, `cost/bill?month=${before}`, { area: 'plateau', roles: ['operator'], name: 'Otto Meyer' })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Neben der Rechnung des Anbieters')
  await expect(region(page, 'own')).toContainText('1.234.567.890')
  await expect(main(page).getByLabel('Monat')).toHaveValue(before)
  await region(page, 'own').getByText('Nach Tag').press('Enter')
  await expect(region(page, 'own').getByRole('listitem').last()).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await context.close()
})

test('whoever may not see what an area costs does not see it here', async ({ browser, bench }) => {
  const context = await browser.newContext()
  await bench.signInAs(context, 'Vera', { tally: ['approver'] })
  expect((await context.request.get(`${bench.address}/api/v1/areas/tally/costs/by-account`)).status()).toBe(403)
  await context.close()
})
