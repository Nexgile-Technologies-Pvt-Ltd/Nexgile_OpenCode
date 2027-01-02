/**
 * PRV-6 (#2481): the company map for somebody who does not see the page, on the local stack: what is said after a press, what has the focus then, and how each page is called.
 * With a real screen reader the map is tested in `by-ear/map.e2e.ts`.
 */
import type { Page } from '@playwright/test'
import { after, answersWith, askable, asked, call, counted, ended, inCountry, line, openAsk, setCompanyMap, useModel, words } from './support/company-map-ask.ts'
import { begin, entriesPath, openEntries, ORDER, saveDraft, sendDrafts } from './support/company-map.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { expect, test } from './support/fixtures.ts'
import { forget, heard, listen } from './support/heard.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await listen(page)
  ;({ shop } = await askable(page, org, { notes: false }))
})
test.afterEach(async ({ page, org }) => {
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

const number = (said: string) => words('said.number', { number: said })
const NO_ANSWER = `${words('cannot')} ${words('why.future')}`
/** The questions, each with what is heard of its answer. */
const QUESTIONS = [
  ['How many customers do we have?', 'card', number('1,110 customers')],
  ['And how many of them are in Germany?', 'card', number('620 customers')],
  ['How many of which customers?', 'which', words('said.which', { question: 'Which customers?', options: 'All customers or New customers' })],
  ['How many customers will we have in October?', 'none', NO_ANSWER],
] as const
const model = answersWith([
  ['in Germany', inCountry('DE', 'How many customers do we have in Germany?')],
  ['of which', call('ask_back', { question: 'Which customers?', options: ['All customers', 'New customers'] })],
  ['in October', call('cannot_answer', { reasons: [{ why: 'future' }], closest: [] })],
  ['How many customers do we have', counted()],
])
/** The answer and the words of a step that took long are heard; the same sentence comes once. */
async function hears(page: Page, sentence: string): Promise<void> {
  await expect.poll(async () => (await heard(page)).filter((one) => one.includes(sentence)).length, { message: sentence }).toBe(1)
  expect(await page.evaluate(() => document.activeElement === document.body), 'the focus is somewhere').toBe(false)
  await forget(page)
}

test('Ask says the number, a question back with what can be chosen, and why there is none', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel(model))
  await openAsk(page, org)
  await forget(page)
  for (const [at, [question, state, sentence]] of QUESTIONS.entries()) {
    const box = at === 0 ? line(page) : after(page)
    await box.fill(question)
    await box.press('Enter')
    await expect(asked(page)).toHaveCount(at + 1)
    await ended(asked(page).last(), state)
    await hears(page, sentence)
  }
})

test('so does a chat of Cowork, where the answer comes after the turn of the chat; whoever comes back to it does not hear it again', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel(model))
  await openAsk(page, org)
  await line(page).fill(QUESTIONS[0][0])
  await line(page).press('Enter')
  await ended(asked(page), 'card')
  await asked(page).locator('[data-go-on-in-cowork]').click()
  const chat = page.locator('[data-direct-chat]')
  const cards = chat.locator('[data-asked-in-chat] [data-asked]')
  await expect(cards).toHaveCount(1, { timeout: 60_000 })
  for (const [at, [question, state, sentence]] of QUESTIONS.slice(1).entries()) {
    await forget(page)
    await chat.getByRole('textbox').fill(question)
    await chat.getByRole('textbox').press('Enter')
    await expect(cards).toHaveCount(at + 2)
    await ended(cards.last(), state)
    await hears(page, sentence)
  }
  // to a new chat and back: the page stays, and so does the answer. After the page was loaded again it is counted again, and that is news
  await page.evaluate(() => { document.documentElement.dataset.sameLoad = '' })
  await page.getByText(en('sidebar.new'), { exact: true }).first().click()
  await expect(cards).toHaveCount(0)
  await forget(page)
  // its chat is called as its first question in the list beside it
  await page.getByText(QUESTIONS[0][0], { exact: true }).first().click()
  await ended(cards.last(), 'none')
  await expect(page.locator('html[data-same-load]')).toHaveCount(1)
  // longer than the voice waits for its turn
  await holds(async () => (await heard(page)).filter((one) => one.includes(NO_ANSWER)), [], 2_500, 'what is heard of an old answer')
})

test('each page and each entry has a title of its own, and a saved entry has the focus once it is there, also when it comes late', async ({ page, org }) => {
  await sendDrafts(page, org, [{ kind: 'object', content: ORDER }])
  const map = en('companyMap.title')
  const titles = new Set<string>()
  await openEntries(page, org)
  for (const tab of ['graph', 'entries', 'sources', 'ask', 'drafts', 'versions', 'quality']) {
    const name = en(`companyMap.tabs.${tab}`)
    await page.getByRole('navigation', { name: en('companyMap.tabs.label') }).getByRole('link', { name, exact: true }).press('Enter')
    await expect(page).toHaveTitle(new RegExp(`^${name} · ${map} · `))
    titles.add(await page.title())
  }
  expect(titles.size).toBe(7)
  await openEntries(page, org, 'entry=object%2Fshop-order')
  await expect(page).toHaveTitle(new RegExp(`^${ORDER.title} · ${en('companyMap.tabs.entries')} · `))

  // the button that had the focus goes away with its form, before the entry is read
  await page.route('**/company-map/**', async (route) => { await new Promise((resolve) => setTimeout(resolve, 600)); await route.continue() })
  await begin(page, org, 'word', 'Late parcel', 'A parcel that came after its day.')
  await saveDraft(page, 'Late parcel')
  await expect(page.getByRole('heading', { name: 'Late parcel', level: 2 })).toBeFocused()
  await holds(() => page.evaluate(() => document.activeElement?.textContent), 'Late parcel', 1_000, 'what has the focus')
  await expect(page).toHaveURL(new RegExp(entriesPath(org, 'entry=word').replace('?', '\\?')))
})
