/**
 * Ask over the company map (ACR-3, docs/cloud/company-map-ask.md#with-the-company-map-over-several-sources), on the local stack with one company in two systems and a scripted model:
 *
 * - A question that no source can answer alone gets its number on a card that names both of them, and below it stands how it was worked out.
 * - What is counted past the map says so on its card. One source says no, and there is no number. The same words a second time need no model.
 * - In the chat of Cowork without a workspace it is the same card.
 */
import { expectNoSeriousViolations } from './support/axe.ts'
import { answersWith, ask, asked, call, ended, keptInBrowser, openAsk, plantInBrowser, questionOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { TURNOVER_BY_REGION, TURNOVER_IN_ALL, twoSources, type TwoSources } from './support/two-sources.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let sources: TwoSources | undefined
test.beforeEach(() => { test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not') })
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await sources.close()
  sources = undefined
})

const QUESTION = 'What did customers with an open complaint buy from us?'
const counts = () => call('count_with_map', { query: TURNOVER_IN_ALL, check_query: TURNOVER_BY_REGION, row: 'last', unit: 'EUR', checked_how: 'As the sum of the regions' })
const INVOICES = { source: 'ERP', row: 'last', sql: 'select count(*) as n from sales.invoices', check_sql: 'select sum(n) as n from (select customer_no, count(*) as n from sales.invoices group by customer_no) c', unit: 'invoices', checked_how: 'As the sum of the customers' }

test('a question over two sources gets one number, says how it was worked out, and has none when one of them says no', async ({ page, org, scriptedModel }) => {
  test.setTimeout(240_000)
  sources = await twoSources(page, org)
  const turnover = Number(await sources.turnover(page))
  const questions: string[] = []
  await useModel(org, await scriptedModel((body) => {
    const question = questionOf(body)
    questions.push(question)
    return question.includes('How many invoices') ? call('count', INVOICES) : counts()
  }))
  await page.setViewportSize(WIDE)
  await openAsk(page, org)

  const one = await ask(page, QUESTION)
  await ended(one, 'card')
  await expect(one.locator('[data-answer-number]')).toContainText(new Intl.NumberFormat('en', { minimumFractionDigits: 2 }).format(turnover))
  await expect(one.locator('[data-asked-source]')).toHaveText('Support, ERP')
  // it can be kept as a page (company-map-kept-answers.e2e.ts), and what is wrong with it can be said
  await expect(one.locator('[data-answer-outside-map]')).toHaveCount(0)
  await expect(one.locator('[data-keep-page], [data-this-is-wrong]')).toHaveCount(2)
  const button = one.locator('[data-worked-out-of]')
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await button.click()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  const plan = one.locator('[data-worked-out]')
  await expect(plan.locator('[data-plan="ok"]')).toBeVisible()
  // it opens below the button, and whoever pressed there sees that it did
  await expect(plan.locator('[data-step]').first()).toBeInViewport()
  await expect(plan.locator('[data-step]').first()).toContainText('Support')
  await expect(plan).toContainText('ERP')
  await expect(plan.locator('[data-step]').last()).toContainText(en('web.data.plan.nothingKept'))
  await shot(page, 'ask-map-card')
  await inBothThemes(page)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'how an answer was worked out, on a phone')
  await shot(page, 'ask-map-phone')
  await page.setViewportSize(WIDE)
  await button.press('Enter')
  await expect(plan).toHaveCount(0)

  // the answer is on the page and in nothing that the browser keeps, and the way there keeps it neither
  expect((await page.request.get(`/api/v1/orgs/${org.id}/company-map/ask/questions`)).headers()['cache-control']).toContain('no-store')
  const kept = await keptInBrowser(page)
  for (const value of [String(turnover), turnover.toFixed(2), new Intl.NumberFormat('en', { minimumFractionDigits: 2 }).format(turnover), QUESTION]) expect(kept).not.toContain(value)
  await plantInBrowser(page, 'found-again')
  expect((await keptInBrowser(page)).match(/found-again(?:-session|-cache)?/g)?.sort()).toEqual(['found-again', 'found-again-cache', 'found-again-session'])

  const past = await ask(page, 'How many invoices are there?')
  await ended(past, 'card')
  await expect(past.locator('[data-answer-outside-map]')).toHaveText(en('dataAnswer.outsideMap'))
  await expect(past.locator('[data-asked-source]')).toHaveText('ERP')
  await expect(past.locator('[data-keep-page], [data-this-is-wrong]')).toHaveCount(2)
  await expect(past.locator('[data-worked-out-of]')).toHaveCount(0)
  await shot(page, 'ask-map-past')

  // the same words: no model is asked, and what the sources say now counts
  const before = questions.length
  await openAsk(page, org)
  const again = await ask(page, QUESTION)
  await ended(again, 'card')
  await expect(again.locator('[data-asked-source]')).toHaveText('Support, ERP')
  expect(questions).toHaveLength(before)

  await sources.inErp('alter table sales.invoices rename to invoices_gone')
  await openAsk(page, org)
  const none = await ask(page, QUESTION)
  await ended(none, 'no')
  await expect(none).toContainText(/"ERP" (?:gave no answer|shows no table)/)
  await expect(none.locator('[data-answer-number]')).toHaveCount(0)
  await shot(page, 'ask-map-none')
  await expectNoSeriousViolations(page)
})

test('the chat of Cowork without a workspace shows the same card, and how it was worked out below it', async ({ page, org, scriptedModel }) => {
  test.setTimeout(180_000)
  sources = await twoSources(page, org)
  await useModel(org, await scriptedModel(answersWith([['open complaint', counts()]])))
  await page.setViewportSize(WIDE)
  await page.goto(`/o/${org.slug}/agents/open`)
  const chat = page.locator('[data-direct-chat]')
  await chat.getByRole('textbox').fill(QUESTION, { timeout: 60_000 })
  await chat.getByRole('textbox').press('Enter')
  const card = chat.locator('[data-asked-in-chat] [data-asked]')
  await ended(card, 'card')
  await expect(card.locator('[data-asked-source]')).toHaveText('Support, ERP')
  await card.locator('[data-worked-out-of]').click()
  await expect(card.locator('[data-plan="ok"]')).toBeVisible()
  await shot(page, 'ask-map-chat')
  await expect(asked(page)).toHaveCount(1)
})
