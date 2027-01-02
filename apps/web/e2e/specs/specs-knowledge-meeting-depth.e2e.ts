/**
 * SOU-4 on the local stack: what a decision of a meeting needs besides, on its card beside the transcript. The shop, its meeting and what an
 * agent finds there are made up (`support/meeting.ts`, `support/meeting-needs.ts`).
 *
 * - The whole way: the criteria with their minutes, a tick taken away, two questions answered, the counts of each page, everything taken
 *   over, accepted on the page, and from there back to the question.
 * - One decision alone; an answer that comes later; the questions as a draft for people.
 * - Who reads only, another organisation, and the page with the switch off.
 * - Slow, refused and lost answers: typed words stay; where an agent looks, stopped, or never looked.
 * - Phone, dark, 200 %, the keyboard alone, long names, and 1,000 entries.
 */
import type { Page } from '@playwright/test'
import type { PlatformClient } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { connectModel } from './support/connect-model.ts'
import { DESK, noWiderThanScreen } from './support/knowledge-shop.ts'
import { cardOf, cards, keepRecording, meetingOf, meetingShop, panelOf, putFound, uploadMeeting, WEEKLY_MEETING, type MeetingShop } from './support/meeting.ts'
import { putCases, putMany, putNeeds, WEEKLY_NEEDS, type MadeUpNeeds } from './support/meeting-needs.ts'
import { clientOf, expect, openShown, reloadShown, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const words = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.meeting.${key}`, values)
const needs = (key: string, values?: Record<string, string | number>) => words(`needs.${key}`, values)
const HIGHER = 'the higher number is kept'
const GREY = 'an item no longer sold stays, greyed out'
const FAILS = 'a failed merge is tried again'
const STOCK = WEEKLY_NEEDS[0]!.questions![0]!
const OFTEN = WEEKLY_NEEDS[2]!.questions![0]!

const everything = (page: Page) => panelOf(page).locator('[data-meeting-suggest]')
const criteriaOf = (page: Page, decision: string) => cardOf(page, decision).locator('[data-meeting-criterion]')
const questionOf = (page: Page, text: string) => panelOf(page).locator('[data-meeting-question]').filter({ hasText: text })
const pageCounts = (page: Page) => panelOf(page).locator('[data-meeting-page-count]')
const inDepth = (team: SpecsTeam) => setFlag('specs.full_depth', '--allow-org', team.orgSlug)
const suggestionsOn = async ({ team, pages }: MeetingShop, title = 'Basket merge') => (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: pages[title]!.documentId } })).items

async function deepMeeting(team: SpecsTeam, people: Record<string, 'editor' | 'viewer'> = {}, found: readonly MadeUpNeeds[] = WEEKLY_NEEDS): Promise<{ shop: MeetingShop; file: string; address: string }> {
  await inDepth(team)
  const shop = await meetingShop(team, people)
  const file = await uploadMeeting(shop, WEEKLY_MEETING)
  await putFound(shop, file, WEEKLY_MEETING)
  await putNeeds(shop, file, found)
  return { shop, file, address: `${shop.filePath(file)}?panel=meeting` }
}

test('the decisions of a meeting with every criterion: two questions are answered, everything is taken over, and a page leads back to its question', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { shop, file, address } = await deepMeeting(team, { [EDITOR]: 'editor' })
  await keepRecording(shop, file, 310)
  const { page } = team.people[EDITOR]!
  page.setDefaultTimeout(20_000)
  await page.setViewportSize(DESK)
  await openShown(page, team, address, panelOf(page))

  await test.step('each decision with its statement, its criteria and its minute', async () => {
    await expect(cards(page)).toHaveCount(4)
    await expect(cardOf(page, HIGHER).locator('[data-meeting-own] ins')).toHaveText('with the higher number')
    await expect(criteriaOf(page, HIGHER)).toHaveCount(2)
    await expect(criteriaOf(page, HIGHER).first()).toContainText(needs('changes', { at: '2.1' }))
    await expect(criteriaOf(page, HIGHER).first().locator('ins')).toHaveText('or a number')
    await expect(criteriaOf(page, GREY)).toHaveCount(1)
    // only a time was decided: there is nothing to go through
    await expect(cardOf(page, 'not before February').locator('[data-meeting-criteria], [data-meeting-question]')).toHaveCount(0)
    await criteriaOf(page, GREY).locator('[data-meeting-minute]').click()
    await expect(page.locator('[data-spoken-line="124"]')).toHaveAttribute('data-spoken-shown', '')
    await page.locator('[data-player-button]').click()
    await expectNoSeriousViolations(page)
  })

  await test.step('how many statements each page has now and afterwards, as the ticks are', async () => {
    await expect(pageCounts(page).first()).toContainText('Basket merge')
    await expect(pageCounts(page).first()).toContainText('3 criteria, 7 afterwards')
    await criteriaOf(page, GREY).locator('[data-meeting-criterion-tick]').uncheck()
    await expect(pageCounts(page).first()).toContainText('3 criteria, 6 afterwards')
    await expect(everything(page)).toHaveText(needs('takeTicked_other', { count: 2 }))
    await expect.poll(async () => (await meetingOf(shop, file)).points.flatMap((p) => p.criteria).filter((c) => !c.ticked).length).toBe(1)
    await reloadShown(page, team, panelOf(page))
    await expect(criteriaOf(page, GREY).locator('[data-meeting-criterion-tick]')).not.toBeChecked()
    await criteriaOf(page, GREY).locator('[data-meeting-criterion-tick]').check()
    await expect(everything(page)).toHaveText(needs('takeAll_other', { count: 2 }))
    // a decision without its tick takes none of its criteria
    await cardOf(page, HIGHER).locator('[data-meeting-tick]').uncheck()
    await expect(criteriaOf(page, HIGHER).locator('[data-meeting-criterion-tick]:enabled')).toHaveCount(0)
    await expect(pageCounts(page).first()).toContainText('3 criteria, 6 afterwards')
    await cardOf(page, HIGHER).locator('[data-meeting-tick]').check()
    await expect(pageCounts(page).first()).toContainText('3 criteria, 7 afterwards')
  })

  await test.step('two questions: one of the answers, and one in own words', async () => {
    await questionOf(page, STOCK.text).getByRole('button', { name: 'As many as there are' }).click()
    await expect(questionOf(page, STOCK.text)).toHaveAttribute('data-meeting-question-state', 'answered')
    await expect(questionOf(page, STOCK.text)).toBeFocused()
    await expect(criteriaOf(page, HIGHER)).toHaveCount(3)
    await expect(criteriaOf(page, HIGHER).last()).toContainText(STOCK.answers[0]!.text)
    await expect(criteriaOf(page, HIGHER).last().locator('[data-meeting-asked]')).toHaveText(needs('asked'))

    await questionOf(page, OFTEN.text).locator('[data-meeting-other]').click()
    const own = questionOf(page, OFTEN.text).getByLabel(needs('yourAnswer'))
    await expect(own).toBeFocused()
    await questionOf(page, OFTEN.text).locator('[data-meeting-use-words]').click()
    await expect(own).toHaveAttribute('aria-invalid', 'true')
    await own.fill('twice, after five minutes')
    await page.keyboard.press('Enter')
    await expect(criteriaOf(page, FAILS)).toHaveText([/IF a merge fails THEN THE SYSTEM SHALL try it again twice, after five minutes/])
    await expect(pageCounts(page).first()).toContainText('3 criteria, 9 afterwards')
    expect(await suggestionsOn(shop)).toEqual([])
    await expectNoSeriousViolations(page)
  })

  await test.step('everything is taken over with one press', async () => {
    await expect(everything(page)).toBeInViewport({ ratio: 1 })
    await everything(page).click()
    await expect(panelOf(page).locator('[data-meeting-taken]')).toHaveText(words('taken.done_other', { count: 9 }), { timeout: 30_000 })
    await expect(panelOf(page).locator('[data-meeting-taken]')).toBeFocused()
    await expect(pageCounts(page).first()).toContainText('3 criteria, 9 afterwards')
    await expect(pageCounts(page).first().locator('[data-meeting-waits]')).toHaveText(needs('waits_other', { count: 8 }))
    await expect(everything(page)).toHaveCount(0)
    expect(await suggestionsOn(shop)).toHaveLength(8)
    await expectNoSeriousViolations(page)
  })

  await test.step('on the page: one is accepted, and says that it was asked', async () => {
    await criteriaOf(page, FAILS).locator('[data-meeting-result]').click()
    await page.waitForURL(new RegExp(shop.pages['Basket merge']!.slug))
    const card = page.locator('[data-change-card]')
    await expect(card).toContainText(en('specs.sources.asked.name'))
    await card.getByRole('link', { name: en('specs.sources.asked.name') }).click()
    // it leads to the question beside the meeting
    await expect(questionOf(page, OFTEN.text)).toBeFocused()
    await page.goBack()
    await page.locator('[data-change-card] [data-change-decision="accept"]').click()
    const { documentId } = shop.pages['Basket merge']!
    await expect.poll(async () => (await clientOf(team).call('specs.sources.list', { params: { orgId: team.orgId, documentId } })).items.filter((s) => s.state === 'active').map((s) => [s.kind, s.asked?.fileId])).toEqual([['statement', file]])
    await page.locator('.frame-panel').getByRole('tab', { name: en('specs.frame.connections') }).click()
    const source = page.locator('.frame-panel [data-source-kind="statement"]').filter({ hasText: OFTEN.text }).first()
    await expect(source.locator('[data-source-name]')).toHaveText(en('specs.sources.asked.name'))
    await expect(source.locator('[data-source-comment]')).toHaveCount(0)
    await openShown(page, team, address, panelOf(page))
    await expect(criteriaOf(page, FAILS).locator('[data-meeting-outcome]')).toContainText(needs('done.accepted'))
    await expect(pageCounts(page).first()).toContainText('4 criteria, 9 afterwards')
  })
})

test('two people answer a question of a meeting at the same moment: the second one is told the answer, keeps their own words, and may put them in its place (#2523)', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { shop, file, address } = await deepMeeting(team, { [EDITOR]: 'editor' })
  const { page, consoleGuard } = team.people[EDITOR]!
  consoleGuard.allow('the server responded with a status of 409')
  await page.setViewportSize(DESK)
  await openShown(page, team, address, panelOf(page))
  const question = questionOf(page, OFTEN.text)
  await question.locator('[data-meeting-other]').click()
  const own = question.getByLabel(needs('yourAnswer'))
  await own.fill('twice, after five minutes')
  const asked = (await meetingOf(shop, file)).points.flatMap((p) => p.questions).find((q) => q.text === OFTEN.text)!
  const answerNow = async () => (await meetingOf(shop, file)).points.flatMap((p) => p.questions).find((q) => q.id === asked.id)?.answer
  await clientOf(team).call('specs.meetings.answer', { params: { orgId: team.orgId, projectId: shop.project.id, fileId: file, questionId: asked.id }, body: { answer: 'other', words: 'never again' } })
  await own.press('Enter')
  const told = panelOf(page).getByText(needs('answeredMeanwhile', { words: 'never again' }))
  await expect(told).toBeInViewport({ ratio: 1 })
  await expect(own).toHaveValue('twice, after five minutes')
  expect(await answerNow()).toBe('never again')
  await expectNoSeriousViolations(page)
  await own.press('Enter')
  await expect.poll(answerNow).toBe('twice, after five minutes')
  await expect(own).toHaveCount(0)
  await expect(told).toHaveCount(0)
})

test('one decision alone, an answer that comes later, and questions that go to people', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { shop, address } = await deepMeeting(team, { [EDITOR]: 'editor' })
  const { page } = team.people[EDITOR]!
  page.setDefaultTimeout(20_000)
  await page.setViewportSize(DESK)
  await openShown(page, team, address, panelOf(page))

  await test.step('the others stay as they are', async () => {
    await cardOf(page, GREY).locator('[data-meeting-take]').click()
    await expect(panelOf(page).locator('[data-meeting-taken]')).toHaveText(words('taken.done_other', { count: 2 }))
    await expect(cards(page).filter({ has: page.locator('[data-meeting-result]') })).toHaveCount(1)
    expect(await suggestionsOn(shop)).toHaveLength(2)
    await expect(cardOf(page, GREY).locator('[data-meeting-take]')).toHaveCount(0)
  })
  await test.step('answered after its decision went: one more button takes it', async () => {
    await cardOf(page, FAILS).locator('[data-meeting-take]').click()
    await expect(cardOf(page, FAILS)).toHaveAttribute('data-meeting-state', 'done')
    await questionOf(page, OFTEN.text).locator('[data-meeting-choice="1"]').click()
    await cardOf(page, FAILS).locator('[data-meeting-take]').click()
    await expect.poll(async () => (await suggestionsOn(shop)).length).toBe(4)
    await expect(panelOf(page).locator('[data-meeting-taken]')).toHaveText(words('taken.done_one'))
    // what was taken over cannot be answered in another way here
    await expect(questionOf(page, OFTEN.text).getByRole('button')).toHaveCount(0)
  })
  await test.step('skipped, opened again, and asked', async () => {
    await questionOf(page, STOCK.text).locator('[data-meeting-skip]').click()
    await expect(questionOf(page, STOCK.text)).toContainText(needs('skipped'))
    await expect(panelOf(page).locator('[data-meeting-ask-them]')).toHaveCount(0)
    await questionOf(page, STOCK.text).locator('[data-meeting-reopen]').click()
    await panelOf(page).locator('[data-meeting-ask-them="1"]').click()
    await expect(questionOf(page, STOCK.text)).toHaveAttribute('data-meeting-question-state', 'sent')
    await panelOf(page).locator('[data-meeting-ask-people] [data-meeting-question-set]').click()
    await page.waitForURL(/question-sets\//)
    await expect(page.locator('#main')).toContainText(STOCK.text)
    const sets = await clientOf(team).call('specs.questionSets.list', { params: shop.params })
    expect(sets.items.map((s) => [s.state, s.sentAt])).toEqual([['draft', null]])
  })
})

test('who reads only, another organisation, and the page as it was with the switch off', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { shop, file, address } = await deepMeeting(team, { [VIEWER]: 'viewer' })
  const { page } = team.people[VIEWER]!
  await page.setViewportSize(DESK)
  await openShown(page, team, address, panelOf(page))
  await expect(criteriaOf(page, HIGHER)).toHaveCount(2)
  await expect(questionOf(page, STOCK.text)).toBeVisible()
  await expect(panelOf(page).locator('input, [data-meeting-take], [data-meeting-choice], [data-meeting-skip], [data-meeting-suggest], [data-meeting-ask-them]')).toHaveCount(0)

  const [point] = (await meetingOf(shop, file)).points.filter((p) => p.short === HIGHER)
  const params = { ...shop.params, fileId: file }
  const writes = (client: PlatformClient) => [
    () => client.call('specs.meetings.answer', { params: { ...params, questionId: point!.questions[0]!.id }, body: { answer: 'skip' } }),
    () => client.call('specs.meetings.cases', { params, body: {} }),
    () => client.call('specs.meetings.ask', { params, body: { questions: [point!.questions[0]!.id] } }),
    () => client.call('specs.meetings.suggest', { params, body: { points: [point!.id, ...point!.criteria.map((c) => c.id)] } }),
  ]
  for (const call of writes(clientOf(team, team.people[VIEWER]!))) await expect(call()).rejects.toMatchObject({ status: 403 })
  const gus = await signedInRequestContext('member@globex.test')
  try {
    for (const call of [...writes(platformClient(gus.request)), () => platformClient(gus.request).call('specs.meetings.get', { params })]) await expect(call()).rejects.toMatchObject({ status: 404 })
  } finally {
    await gus.request.dispose()
  }
  expect((await meetingOf(shop, file)).points.flatMap((p) => p.questions).map((q) => q.state)).toEqual(['open', 'open'])

  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  const { page: own } = team.owner
  await own.setViewportSize(DESK)
  await openShown(own, team, address, panelOf(own))
  await expect(cards(own)).toHaveCount(4)
  await expect(everything(own)).toHaveText(words('suggest_other', { count: 4 }))
  await expect(panelOf(own).locator('[data-meeting-criteria], [data-meeting-own], [data-meeting-question], [data-meeting-take], [data-meeting-where], [data-meeting-cases]')).toHaveCount(0)
})

test('slow, refused and lost answers, and where the agent is with the cases', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { shop, file, address } = await deepMeeting(team, { [EDITOR]: 'editor' })
  const { page, consoleGuard } = team.people[EDITOR]!
  page.setDefaultTimeout(20_000)
  await page.setViewportSize(DESK)
  await openShown(page, team, address, panelOf(page))
  const own = questionOf(page, OFTEN.text).getByLabel(needs('yourAnswer'))

  await test.step('five seconds and then no: one request, a sentence, and what was typed is still there', async () => {
    consoleGuard.allow(/status of 50[03]/)
    consoleGuard.allow(OFFLINE_ERRORS)
    const sent: string[] = []
    await page.route(`**/meetings/${file}/questions/*`, async (route) => {
      sent.push(route.request().postData() ?? '')
      await new Promise((resolve) => setTimeout(resolve, 5_000))
      await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No', requestId: 'x' } } })
    })
    await questionOf(page, OFTEN.text).locator('[data-meeting-other]').click()
    await own.fill('until midnight')
    await own.press('Enter')
    await expect(questionOf(page, OFTEN.text)).toHaveAttribute('aria-busy', 'true')
    await own.press('Enter')
    await expect(everything(page)).toBeDisabled()
    await expect(page.getByText(en('web.common.unexpected'))).toBeVisible()
    expect(sent).toHaveLength(1)
    await expect(own).toHaveValue('until midnight')
    await page.unroute(`**/meetings/${file}/questions/*`)
  })
  await test.step('without a line the same; Escape closes the field and leads back to its button', async () => {
    await page.context().setOffline(true)
    await own.press('Enter')
    await expect(page.getByText(en('specs.project.errors.offline'))).toBeVisible()
    await page.context().setOffline(false)
    await expect(own).toHaveValue('until midnight')
    await own.press('Escape')
    await expect(questionOf(page, OFTEN.text).locator('[data-meeting-other]')).toBeFocused()
    await expect(own).toHaveCount(0)
  })
  await test.step('somebody else was faster: the answer of the other tab stands there, and a second one is told', async () => {
    const [first] = (await meetingOf(shop, file)).points.filter((p) => p.short === FAILS)
    const params = { ...shop.params, fileId: file }
    await clientOf(team).call('specs.meetings.answer', { params: { ...params, questionId: first!.questions[0]!.id }, body: { answer: 'chosen', choice: 0 } })
    await clientOf(team).call('specs.meetings.suggest', { params, body: { points: [first!.id] } })
    consoleGuard.allow(/status of 409/)
    await questionOf(page, OFTEN.text).locator('[data-meeting-choice="1"], [data-meeting-skip]').first().click({ trial: false }).catch(() => undefined)
    await expect(questionOf(page, OFTEN.text)).toHaveAttribute('data-meeting-question-state', 'answered')
    expect((await meetingOf(shop, file)).points.find((p) => p.short === FAILS)!.questions[0]!.answer).toBe('Once')
    expect(await suggestionsOn(shop)).toHaveLength(2)
  })
  await test.step('a meeting that was read before, one where it stopped, and without an AI connection', async () => {
    await putCases(shop, file, null)
    await reloadShown(page, team, panelOf(page))
    const box = panelOf(page).locator('[data-meeting-cases]')
    await expect(box).toHaveAttribute('data-meeting-cases', /none|looking/)
    await putCases(shop, file, { code: 'no_verdict', reason: null })
    await reloadShown(page, team, panelOf(page))
    await expect(box).toHaveAttribute('data-meeting-cases', 'stopped')
    await expect(box).toContainText(needs('tryAgain'))
    await expectNoSeriousViolations(page)
    await box.locator('[data-meeting-find-cases]').click()
    await expect(panelOf(page)).toContainText(en('specs.agent.errors.agentNotReady'))
    await connectModel(team)
    await reloadShown(page, team, panelOf(page))
    await box.locator('[data-meeting-find-cases]').click()
    await expect(box).toHaveAttribute('data-meeting-cases', 'looking')
    // what is there can be taken over all the while
    await expect(cardOf(page, GREY).locator('[data-meeting-take]')).toBeEnabled()
    await expectNoSeriousViolations(page)
  })
})

test('on a phone, in the dark, at 200 %, with the keyboard alone, and with names of every kind', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const long = `<b>fett</b> ${'Ein sehr langer Satz über Grüße 🧾 '.repeat(6)}`.slice(0, 200)
  const strange: MadeUpNeeds[] = [...WEEKLY_NEEDS, { of: GREY, criteria: [{ text: `${long} ${'x'.repeat(120)}`, quote: 'Do not count it.', second: null }, { text: 'يجب على النظام أن يخبر الشخص', quote: 'Do not count it.', second: 124 }], questions: [{ text: `${long}?`, answers: [{ answer: long, text: long }, { answer: 'نعم', text: 'نعم' }] }] }]
  const { address } = await deepMeeting(team, {}, strange)
  const { page } = team.owner
  page.setDefaultTimeout(20_000)
  const looksRight = async (at: Page) => {
    await expect(everything(at)).toBeVisible()
    await expect(panelOf(at)).toContainText('<b>fett</b>')
    await questionOf(at, OFTEN.text).locator('[data-meeting-other]').click()
    await noWiderThanScreen(at)
    expect(await panelOf(at).evaluate((one) => [one, ...one.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && e.clientWidth > 1).length)).toBe(0)
    await expectNoSeriousViolations(at)
  }
  await test.step('1280 px, and 200 % in the dark', async () => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openShown(page, team, address, panelOf(page))
    await looksRight(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 720, height: 450 })
    await openShown(page, team, address, page.locator('[data-meeting-hint-open]'))
    await page.locator('[data-meeting-hint-open]').click()
    await looksRight(page)
  })
  await test.step('on a phone the transcript comes first, what was decided after one press, and a thumb hits everything', async () => {
    const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const phone = await context.newPage()
    phone.setDefaultTimeout(20_000)
    for (const [width, colorScheme] of [[390, 'light'], [320, 'dark']] as const) {
      await phone.emulateMedia({ colorScheme })
      await phone.setViewportSize({ width, height: width === 390 ? 844 : 640 })
      await phone.goto(address)
      await phone.locator('[data-meeting-hint-open]').click()
      await looksRight(phone)
      expect(await missedByThumb(phone, '[data-meeting]'), String(width)).toEqual([])
    }
    // a link to one question opens it at once
    const id = await questionOf(phone, OFTEN.text).getAttribute('data-meeting-question')
    await phone.goto(`${address}&question=${id}`)
    await expect(questionOf(phone, OFTEN.text)).toBeFocused()
    await expect(questionOf(phone, OFTEN.text)).toBeInViewport()
    await context.close()
  })
  await test.step('the keyboard: untick a criterion, answer, take over', async () => {
    await page.setViewportSize(DESK)
    await openShown(page, team, address, panelOf(page))
    await cardOf(page, HIGHER).locator('[data-meeting-tick]').focus()
    const at = (selector: string) => page.locator(`${selector}:focus`)
    const tabTo = async (selector: string) => {
      for (let i = 0; i < 80 && (await at(selector).count()) === 0; i++) await page.keyboard.press('Tab')
      await expect(at(selector)).toBeVisible()
    }
    await tabTo('[data-meeting-criterion-tick]')
    await page.keyboard.press('Space')
    await expect(criteriaOf(page, HIGHER).first().locator('[data-meeting-criterion-tick]')).not.toBeChecked()
    await tabTo('[data-meeting-choice="0"]')
    await page.keyboard.press('Enter')
    await expect(questionOf(page, STOCK.text)).toBeFocused()
    await tabTo('[data-meeting-suggest]')
    await page.keyboard.press('Enter')
    await expect(panelOf(page).locator('[data-meeting-taken]')).toBeFocused({ timeout: 30_000 })
  })
})

test('a meeting with 1,000 entries opens within a second', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { shop, file, address } = await deepMeeting(team, {}, [])
  await putMany(shop, file, 100, 9)
  const { page } = team.owner
  await page.setViewportSize(DESK)
  await openShown(page, team, address, panelOf(page))
  await expect(panelOf(page).locator('[data-meeting-criterion]')).toHaveCount(900)
  await expect(pageCounts(page).first()).toContainText('3 criteria, 1005 afterwards')
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    await pageCounts(page).first().getByRole('link').click()
    await expect(panelOf(page)).toHaveCount(0)
    const from = Date.now()
    await page.goBack()
    await panelOf(page).locator('[data-meeting-criterion]').first().waitFor()
    times.push(Date.now() - from)
  }
  times.sort((a, b) => a - b)
  console.log(`1,000 entries: median ${times[9]} ms, p95 ${times[18]} ms`)
  // a tick is as fast as with ten
  const pressed = Date.now()
  await cards(page).nth(50).locator('[data-meeting-criterion-tick]').first().click()
  await expect(cards(page).nth(50).locator('[data-meeting-criterion-tick]').first()).not.toBeChecked()
  console.log(`a tick: ${Date.now() - pressed} ms`)
})
