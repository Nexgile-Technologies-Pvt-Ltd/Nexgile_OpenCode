/** Somebody says what was wrong about an answer out of tables, and whoever answers for its meaning looks at it (DAT-6, #2008). */
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'
import { talking } from './support/talk.ts'
import { fits } from './support/work.ts'

const BY_MONTH = 'How did turnover change by month in 2026, compared with 2025?'
const SAYS = 'This is what the tables say'
const FINANCE = { area: 'figures-two', roles: ['finance-lead'] }
// with a role of the Console beside those of the package: whoever has none of these finds the page by the mail
const OWNERS = ['finance-head', 'sales-head', 'auditor']
const open = (browser: Browser, more: BrowserContextOptions = {}) => browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-GB', ...more })
const main = (page: Page) => page.getByRole('main')
const voiceOf = async (page: Page): Promise<string[]> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)

async function looksRight(page: Page): Promise<void> {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
}
async function ownerOf(bench: Bench, browser: Browser, more: BrowserContextOptions = {}, path = 'sources') {
  const context = await open(browser, more)
  await listen(context)
  await bench.signInAs(context, 'Hanna', { [FINANCE.area]: OWNERS })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${FINANCE.area}/${path}`)
  return page
}

test('the normal way: thumb down, what was wrong, and the owner of the number has looked at it', async ({ bench, browser }) => {
  const context = await open(browser)
  await listen(context)
  const { page, get, conversation } = await talking(bench, context, BY_MONTH, FINANCE)
  await expect(main(page).getByText(SAYS).first()).toBeVisible()
  await main(page).getByRole('button', { name: 'This answer is not good' }).click()
  const wrong = main(page).getByRole('group', { name: 'What was wrong?' })
  await expect(wrong.getByRole('button')).toHaveText(['The number', 'The time', 'The rows'])
  await looksRight(page)
  // with the keyboard alone
  await wrong.getByRole('button', { name: 'The number' }).focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(wrong.getByRole('button', { name: 'The time' })).toHaveAttribute('aria-pressed', 'true')
  await main(page).getByLabel('What should it have said?').fill('The business year ends in June')
  await page.keyboard.press('Enter')
  await expect.poll(() => voiceOf(page)).toContain('Your reason was taken.')
  const run = (await get(`conversations/${conversation}/messages`)).messages[1].run
  expect((await get(`runs/${run}/quality`)).marks).toMatchObject([{ good: false, wrong: 'time', why: 'The business year ends in June' }])
  // what was said before stands there again
  await main(page).getByRole('button', { name: 'Say why' }).click()
  await expect(wrong.getByRole('button', { name: 'The time' })).toHaveAttribute('aria-pressed', 'true')

  const inbox = await ownerOf(bench, browser, {}, 'inbox')
  await inbox.getByRole('link', { name: 'Somebody said that answers with 2 entries of the business map were not right' }).click()
  const list = main(inbox).getByRole('region', { name: 'Answers that were not right' })
  const turnover = list.getByRole('listitem').filter({ hasText: 'Number turnover of figures' })
  await expect(turnover).toContainText('The time: 1 answer')
  await expect(turnover).toContainText('Owner: finance-head')
  // no word of the case
  await expect(main(inbox)).not.toContainText('June')
  await looksRight(inbox)
  await expect(turnover.getByRole('button', { name: 'I have looked at it' })).toHaveAccessibleDescription(/Number turnover of figures/)
  await turnover.getByRole('button', { name: 'I have looked at it' }).dblclick()
  await expect(turnover).toHaveCount(0)
  await expect.poll(() => voiceOf(inbox)).toContain('You have looked at it. When somebody says it again, it comes back.')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await list.getByRole('button', { name: 'I have looked at it' }).click()
  await expect(list).toHaveCount(0)
})

test('an answer without tables asks for one line and nothing else', async ({ bench, browser }) => {
  const context = await open(browser)
  const { page } = await talking(bench, context, 'What is an invoice?', { area: 'desk-one' })
  await main(page).getByRole('button', { name: 'This answer is not good' }).click()
  await expect(main(page).getByLabel(/^What was wrong\?/)).toBeVisible()
  await expect(main(page).getByRole('group', { name: 'What was wrong?' })).toHaveCount(0)
})

test('on a phone, in German: whoever is not the owner reads it and is offered nothing', async ({ bench, browser }) => {
  const area = 'figures-three'
  const context = await open(browser, { locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const { page } = await talking(bench, context, BY_MONTH, { ...FINANCE, area })
  await main(page).getByRole('button', { name: 'Diese Antwort ist nicht gut' }).click()
  const wrong = main(page).getByRole('group', { name: 'Was war falsch?' })
  await expect(wrong.getByRole('button')).toHaveText(['Die Zahl', 'Der Zeitraum', 'Die Zeilen'])
  await looksRight(page)
  await wrong.getByRole('button', { name: 'Die Zeilen' }).click()
  // the other one of this name sends a message
  await main(page).getByRole('listitem').getByRole('button', { name: 'Senden' }).click()
  await expect(wrong).toHaveCount(0)

  await page.goto(`${bench.address}/areas/${area}/sources`)
  const list = main(page).getByRole('region', { name: 'Antworten, die nicht richtig waren' })
  await expect(list).toContainText('Die Zeilen: 1 Antwort')
  await expect(list.getByRole('button')).toHaveCount(0)
  await looksRight(page)
})

test('the page of the case says what was wrong, and takes another word for it', async ({ bench, browser }) => {
  const context = await open(browser)
  await listen(context)
  const { page, get, conversation } = await talking(bench, context, BY_MONTH, { area: 'figures-four', roles: ['finance-lead', 'operator'] })
  await expect(main(page).getByRole('button', { name: 'This answer is not good' })).toBeVisible()
  const run = (await get(`conversations/${conversation}/messages`)).messages[1].run
  await page.goto(`${bench.address}/areas/figures-four/runs/${run}`)
  const quality = main(page).getByRole('region', { name: 'How good was it?' })
  await quality.getByRole('button', { name: 'Not good' }).click()
  await quality.getByRole('group', { name: 'What was wrong?' }).getByRole('button', { name: 'The rows' }).click()
  await expect.poll(async () => (await get(`runs/${run}/quality`)).marks[0].wrong).toBe('rows')
  await expect.poll(() => voiceOf(page)).toContain('Thank you. Whoever answers for the meaning of this number hears of it.')
  // the line keeps what was chosen
  await quality.getByLabel('Why, in one line').fill('Without the cancelled ones')
  await quality.getByRole('button', { name: 'Save the line' }).click()
  await expect.poll(async () => (await get(`runs/${run}/quality`)).marks[0]).toMatchObject({ wrong: 'rows', why: 'Without the cancelled ones' })
  await looksRight(page)
})
