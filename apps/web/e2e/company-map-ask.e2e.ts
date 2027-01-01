/**
 * USE-10 (#2474): Ask, one line for everybody, without a workspace (docs/cloud/company-map-ask.md), on the local stack with a made-up company in its PostgreSQL and a scripted model.
 */
import { type FakeTurn, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { after, answersWith, ask, askable, asked, before, byCountry, call, counted, ended, inCountry, line, openAsk, questionOf, setCompanyMap, useModel, words } from './support/company-map-ask.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let shop: Shop | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  ;({ shop } = await askable(page, org))
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

test('a question gets its number on a card, one goes on from there, and what cannot be answered says why', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel((body) => {
    const question = questionOf(body)
    if (question.includes('And how many of them are in Germany')) return inCountry('DE', 'How many customers do we have in Germany?')
    if (question.includes('by country')) return byCountry()
    if (question.includes('in October')) return call('cannot_answer', { reasons: [{ why: 'future' }, { why: 'meaning', of: 'active' }], closest: [1, 2] })
    if (question.includes('How many customers do we have')) return counted()
    return call('cannot_answer', { reasons: [{ why: 'other' }], closest: [] })
  }))
  await page.setViewportSize(WIDE)
  await openAsk(page, org)
  await expect(page.locator('[data-may-see]')).toContainText('company')
  await inBothThemes(page)
  await shot(page, 'empty')
  const one = await ask(page, 'How many customers do we have?')
  await ended(one, 'card')
  await shot(page, 'card')
  await inBothThemes(page)
  await after(page).fill('And how many of them are in Germany?')
  await after(page).press('Enter')
  await expect(asked(page)).toHaveCount(2)
  await ended(asked(page).last(), 'card')
  await shot(page, 'after')
  const no = await ask(page, 'How many active customers will we have in October?')
  await ended(no, 'none')
  await expect(no).toContainText(words('why.future'))
  await shot(page, 'refused')
  await inBothThemes(page)
  const rows = await ask(page, 'How many customers do we have by country?')
  await ended(rows, 'card')
  await shot(page, 'rows')
  await expect(before(page)).toHaveCount(4)
  await expectNoSidewaysScroll(page, 'an answer')
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'an answer on a phone')
  await shot(page, 'phone')
  await expect(line(page)).toBeVisible()
})

test('on Home a question for a number goes to Ask, and in the chat of Cowork its card stands below the words, also after the page was loaded again', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel(answersWith([['How many customers do we have', counted()], ['And in Germany', inCountry('DE', 'How many customers do we have in Germany?')]])))
  await page.setViewportSize(WIDE)
  await page.goto(`/o/${org.slug}/home`)
  const box = page.locator('[data-home-box] textarea')
  await expect(page.getByText(en('web.home.ask.hint'))).toBeVisible({ timeout: 60_000 })
  await box.fill('Write a letter to our customers')
  await expect(page.locator('[data-home-reason="agents"]')).toBeVisible()
  await box.fill('How many customers do we have?')
  await expect(page.locator('[data-home-start]')).toHaveText(en('web.home.ask.start'))
  await shot(page, 'home')
  await inBothThemes(page)
  await box.press('Enter')
  await ended(asked(page), 'card')
  await expect(page).toHaveURL(/map\/ask\?question=/)
  await expect(asked(page).locator('[data-answer-number]')).toContainText('customers')
  const number = await asked(page).locator('[data-answer-number]').textContent()

  // Go on in Cowork: a chat that begins with the card of the answer, which is not counted again
  await asked(page).locator('[data-go-on-in-cowork]').click()
  const chat = page.locator('[data-direct-chat]')
  const cards = chat.locator('[data-asked-in-chat] [data-asked]')
  await expect(cards.locator('[data-answer-number]')).toHaveText(number!, { timeout: 60_000 })
  await expect(chat.locator('[data-direct-answer]')).toHaveCount(0)
  await shot(page, 'cowork')
  await chat.getByRole('textbox').fill('Hello there')
  await chat.getByRole('textbox').press('Enter')
  await expect(chat.locator('[data-direct-answer]').last()).toContainText('You said: Hello there')
  await chat.getByRole('textbox').fill('How many customers do we have?')
  await chat.getByRole('textbox').press('Enter')
  await expect(cards).toHaveCount(2)
  await ended(cards.last(), 'card')
  await expect(cards.last().locator('[data-answer-number]')).toHaveText(number!)
  await chat.getByRole('textbox').fill('And in Germany?')
  await chat.getByRole('textbox').press('Enter')
  await expect(cards).toHaveCount(3)
  await ended(cards.last(), 'card')
  await shot(page, 'chat')
  await inBothThemes(page)
  await page.reload()
  await ended(cards, 'card')
  // the answer that the chat began with stands there in words until somebody has it counted again
  await expect(chat.locator('[data-count-again]')).toHaveCount(2)
  await expect(chat.locator('[data-answer-kept]')).toHaveCount(1)
  await expect(chat.locator('[data-answer-kept]')).toContainText(number!)
  await chat.locator('[data-count-again]').first().click()
  await expect(cards).toHaveCount(2)
  await expect(chat.locator('[data-answer-kept]')).toHaveCount(0)
  await ended(cards.first(), 'card')
  await expect(cards.first().locator('[data-answer-number]')).toHaveText(number!)
})

test('in the chat of Cowork what was asked last stays in sight when the answer above it comes later, and the same words again are counted again', async ({ page, org, scriptedModel }) => {
  let go = () => {}
  const held = new Promise<void>((done) => { go = done })
  const says = answersWith([['by country', byCountry()], ['How many customers', counted()]])
  const model = await scriptedModel((body, ...rest) => {
    const turn = says(body, ...rest) as FakeTurn
    return offeredToolName(body, /^ask_company_data$/) === undefined && questionOf(body).includes('by country') ? { ...turn, holdUntil: held } : turn
  })
  await useModel(org, model)
  // about as low as the window of a small notebook: a chart above moves what is below it out of the window
  await page.setViewportSize({ width: 1280, height: 640 })
  await page.goto(`/o/${org.slug}/agents/open`)
  const chat = page.locator('[data-direct-chat]')
  const cards = chat.locator('[data-asked-in-chat] [data-asked]')
  const say = async (text: string) => { const box = chat.getByRole('textbox'); await box.fill(text, { timeout: 60_000 }); await box.press('Enter'); await expect(chat.locator('.home-chat-bubble').last()).toHaveText(text) }
  await say('How many customers do we have by country?')
  await expect(cards).toHaveCount(1)
  await say('How many customers do we have?')
  await expect(cards).toHaveCount(2)
  await ended(cards.last(), 'card')
  await expect(cards.first()).toHaveAttribute('data-asked-state', 'asking')
  go()
  await ended(cards.first(), 'card')
  await expect(cards.last().locator('[data-answer-number]')).toBeInViewport()
  await shot(page, 'chat-in-sight')

  // no model is asked whether the card above is enough
  const handedOver = () => model.requests.filter(({ body }) => offeredToolName(body, /^ask_company_data$/) !== undefined).length
  const times = handedOver()
  await say('How many customers do we have')
  await expect(cards).toHaveCount(3)
  await ended(cards.last(), 'card')
  await expect(cards.last().locator('[data-answer-number]')).toBeInViewport()
  expect(handedOver()).toBe(times)
})
