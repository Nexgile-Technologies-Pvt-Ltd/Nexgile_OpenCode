/**
 * DFT on the local stack: what a difference between code and documents looks like to the people of a project. The differences are written
 * down by the platform's own code as an agent's would be (`support/differences.ts`); the marks, the Git host's pushes and what follows from
 * them are the stack's.
 *
 * - DFT-2: a mark on each document, on the exact words, with what the code says, the question and **Open the difference**; it goes when a
 *   person decides or the code agrees again, while the page is open, and comes back with the difference. With the new screens and without them;
 *   a Viewer; a phone; keyboard alone; what a second check finds again makes no second mark.
 * - DFT-3: the page of a difference (`…/differences/<number>`) and the same beside a document: what each side says with the words that
 *   differ marked, the answers, the ways past them, Before and Next through those that wait; two people at once, a refusal, slow answers;
 *   a Viewer; code that somebody may not see; it ends while it is open; phone, zoom, both themes, keyboard alone.
 * - DFT-4: what follows from an answer: the bug with everything in it and its brief, taken back, done again, closed without a fix, and ended by
 *   the push; Cowork with two presses, or by asking somebody who may; the suggestions of the agent in both documents and what it would change
 *   in a test (needs runner containers: `NEXGILE_DEV_RUNNERS=provider`, with a scripted model), all accepted and all rejected; an agent that
 *   cannot; a question with the person and the words written beforehand; phone, zoom, both themes.
 * - QAL-2: one mistake of the code has one bug, whatever was decided about its lines before: another difference, or an open point. Five sides
 *   of which four agree, each in its own words: only the code differs from them, and none of the four has to change.
 */
import type { Browser, Page } from '@playwright/test'
import type { Difference } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers, StartScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { startThreadsWithoutAsking } from '../support/scripted.ts'
import { createReadyWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { shareConnection } from './support/chat-turns.ts'
import { BASKET_JOB, basketDifference, basketJob, basketShop, decideDifference, DESIGN, differenceOf, found, marksOn, QUESTION, reopenDifference, REQUIREMENT, sideways, wellMade, type BasketShop, type NewDifference } from './support/differences.ts'
import { bar, cards, chipsInText } from './support/findings.ts'
import { editorContent, openDocument, seedDocuments } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const TEAM = [
  { email: EDITOR, orgRole: 'editor' },
  { email: VIEWER, orgRole: 'viewer' },
] as const
const ROLES = { [EDITOR]: 'editor', [VIEWER]: 'viewer' } as const

const soon = (timeout = 30_000) => ({ timeout, intervals: [100, 250, 500] })
const openPage = (page: Page, team: SpecsTeam, shop: BasketShop, kind: 'requirements' | 'design') => openDocument(page, team, shop, kind)
const state = async (shop: BasketShop, documentId: string) => (await marksOn(shop, documentId)).map((t) => [t.status, t.difference?.number, t.difference?.state])

test('DFT-2: both documents have a mark that says what the code says and opens the difference; it goes with an answer and with the code, and comes back', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...TEAM])
  await setNewScreens(team, true)
  const shop = await basketShop(team, fakeGithub, ROLES)
  const page = team.people[EDITOR]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  await openPage(page, team, shop, 'requirements')
  await expect(bar(page)).toHaveCount(0)

  // found while somebody has the page open: the mark comes to it
  const started = Date.now()
  expect(await found(shop, [basketDifference(shop)])).toMatchObject([{ is: 'new', number: 1 }])
  await expect.poll(() => chipsInText(page), soon()).toEqual(['Differs, 1 of 1'])
  console.log(`[dft-2] the mark stood in the open page ${Date.now() - started} ms after the check wrote the difference down`)
  await expect(editorContent(page).locator('.spec-finding-words')).toHaveText(REQUIREMENT)
  await expect(bar(page)).toContainText('1 differs')

  // its card: what the code says, the question, and the way to the difference; no way to settle it here
  await openPanel(page, 'comments')
  const card = cards(page).first()
  await expect(card.locator('[data-finding-text]')).toContainText('The code says something else: 60 days.')
  await expect(card.locator('[data-finding-text]')).toContainText(`Difference 1: ${QUESTION}`)
  await expect(card.locator('[data-finding-text]')).toContainText(`Source: commit ${shop.commit.slice(0, 7)}, ${BASKET_JOB}`)
  await expect(card.getByRole('link', { name: BASKET_JOB, exact: true })).toBeVisible()
  await expect(card.locator('[data-finding-dismiss]')).toHaveCount(0)
  const open = card.locator('[data-open-difference="1"]')
  await expect(open).toHaveAccessibleName('Open the difference: Differs, 1 of 1')
  await expectNoSeriousViolations(page)
  await card.locator('[data-finding-open]').click()
  await expect(page.locator('[data-comment-thread-view] [data-difference-state="open"]')).toHaveText('Difference 1: a person decides which side is right.')

  // the same on the design, for somebody who may only read
  const viewer = team.people[VIEWER]!.page
  await viewer.setViewportSize({ width: 1440, height: 900 })
  await openPage(viewer, team, shop, 'design')
  await expect.poll(() => chipsInText(viewer), soon()).toEqual(['Differs, 1 of 1'])
  await expect(editorContent(viewer).locator('.spec-finding-words')).toHaveText(DESIGN)
  await openPanel(viewer, 'comments')
  await expect(cards(viewer).first().locator('[data-finding-actions] >> css=button')).toHaveCount(0)
  await cards(viewer).first().locator('[data-open-difference]').press('Enter')
  await expect(viewer.locator('[data-side-sheet] [data-difference-question]')).toHaveText(QUESTION)
  await viewer.keyboard.press('Escape')
  await expect(viewer.locator('[data-side-sheet]')).toHaveCount(0)

  // a second check finds it again: one record, one mark
  expect(await found(shop, [basketDifference(shop, { question: 'When is a saved basket deleted?' })])).toMatchObject([{ is: 'known', number: 1 }])
  expect((await differenceOf(shop)).findings).toHaveLength(2)

  // the document is right: the mark goes from the page that is open, with the reason in the comment
  await decideDifference(shop, { answer: 'code_wrong', reason: 'Customer service promised 90 days.' })
  await expect.poll(() => chipsInText(page), soon()).toEqual([])
  await expect.poll(() => state(shop, shop.design), soon()).toEqual([['resolved', 1, 'code_wrong']])
  const settled = (await marksOn(shop, shop.requirements))[0]!
  expect(settled.comments.map((c) => c.source)).toEqual(['automation', 'person'])

  // opened again: the same two comments, no new ones
  await reopenDifference(shop)
  await expect.poll(() => chipsInText(page), soon()).toEqual(['Differs, 1 of 1'])
  expect((await marksOn(shop, shop.requirements)).map((t) => t.id)).toEqual([settled.id])

  // the code is put right: a push ends it, and one that takes the change back opens it again
  await shop.push({ [BASKET_JOB]: basketJob(90) }, 'Keep baskets for 90 days')
  await expect.poll(() => chipsInText(page), soon(60_000)).toEqual([])
  expect((await differenceOf(shop)).state).toBe('gone')
  await shop.push({ [BASKET_JOB]: basketJob(60) }, 'Revert "Keep baskets for 90 days"')
  await expect.poll(() => chipsInText(page), soon(60_000)).toEqual(['Differs, 1 of 1'])
  expect(await state(shop, shop.requirements)).toEqual([['open', 1, 'open']])
  await reloadShown(page, team, editorContent(page))
  await expect.poll(() => chipsInText(page), soon()).toEqual(['Differs, 1 of 1'])
  await openPanel(page, 'comments')
  await expect(page.locator('[data-findings-title]')).toHaveText('1 thing stands in the way of building this.')

  // the code is right: the mark stays until the words are changed, and says that nobody has to decide anything any more
  const right = (await differenceOf(shop)).places.find((place) => place.kind === 'code')!.position ?? undefined
  await decideDifference(shop, { answer: 'text_wrong', right })
  await expect.poll(() => chipsInText(page), soon()).toEqual(['Differs, decided, 1 of 1'])
  await expect(page.locator('[data-findings-title]')).toHaveText('Nothing that stands in the way of building.')
  await expect(page.locator('[data-findings-decided]')).toHaveText('1 is decided, and the change is still to come.')
  await expect(cards(page).first().locator('[data-difference-state="text_wrong"]')).toHaveText('Difference 1 is decided: the documents have to change.')
  await expectNoSeriousViolations(page)
})

test('DFT-2: on a phone the mark, its card and the way to the difference stay inside the page', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...TEAM])
  await setNewScreens(team, true)
  const shop = await basketShop(team, fakeGithub, ROLES)
  await found(shop, [basketDifference(shop)])
  await expect.poll(async () => (await marksOn(shop, shop.requirements)).length, soon()).toBe(1)
  const page = team.people[EDITOR]!.page
  await page.setViewportSize({ width: 390, height: 844 })
  await openPage(page, team, shop, 'requirements')
  await expect.poll(() => chipsInText(page), soon()).toEqual(['Differs, 1 of 1'])
  // the number of the bar shows the words and covers nothing (RVW-4); the mark at them opens its card
  await bar(page).locator('[data-findings-kind="differs"]').click()
  const mark = editorContent(page).locator('[data-finding-chip]')
  await expect(mark).toBeInViewport()
  const open = page.locator('[data-open-difference="1"]').first()
  await expect(open).toBeHidden()
  await mark.click()
  await expect(open).toBeVisible()
  const box = (await open.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await expectNoSeriousViolations(page)
})

test('DFT-2: without the new screens the comment says the same and has the same way to the difference', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...TEAM])
  await setNewScreens(team, false)
  const shop = await basketShop(team, fakeGithub, ROLES)
  await found(shop, [basketDifference(shop)])
  await expect.poll(async () => (await marksOn(shop, shop.requirements)).length, soon()).toBe(1)
  const page = team.people[EDITOR]!.page
  await openPage(page, team, shop, 'requirements')
  await expect(bar(page)).toHaveCount(0)
  await openPanel(page, 'comments')
  await page.locator('[data-comment-thread-author]').first().click()
  const thread = page.locator('[data-comment-thread-view]')
  await expect(thread).toContainText('The code says something else: 60 days.')
  await expect(thread.locator('[data-difference-state="open"]')).toBeVisible()
  await expect(thread.locator('[data-open-difference="1"]')).toHaveText('Open the difference')
  await expectNoSeriousViolations(page)
  // DFT-3: the page of a difference is one of the new screens; until then its address leads to the project, whose home says what waits
  await thread.locator('[data-open-difference="1"]').press('Enter')
  await expect(page).toHaveURL(new RegExp(`${specsPaths.project(team.orgSlug, shop.project.key)}$`))
})

// ── DFT-3 ─────────────────────────────────────────────────────────────────────

const PULL_REQUEST = { number: 214, title: 'Smaller basket table', author: 'mia-member' }
const GIFTS = 'How long is a gift list kept?'
const DEVICES = 'Is the same basket on every device?'
/** Two texts that say different things, and one about code that no design speaks of. */
const between = (shop: BasketShop): NewDifference => ({
  question: GIFTS,
  passages: [
    { documentId: shop.requirements, anchor: '1.2', says: REQUIREMENT, value: '90 days' },
    { documentId: shop.design, anchor: 'Overview', says: 'The baskets are in one table.', value: '30 days' },
  ],
  code: [],
  opinion: { side: 'unsure' },
})
const LINES = Array.from({ length: 20 }, (_, i) => (i === 12 ? 'const SHARED = false' : `// line ${i + 1} of the job`)).join('\n')
const devices = (shop: BasketShop): NewDifference => ({
  question: DEVICES,
  passages: [
    { documentId: shop.requirements, anchor: '1.1', says: 'THE SYSTEM SHALL show the same basket on every device', value: 'every device' },
    { documentId: shop.design, anchor: 'Overview', says: null },
  ],
  code: [{ path: 'jobs/devices.ts', text: LINES, line: LINES, value: 'false' }],
  opinion: { side: 'code', reason: 'The switch is off since the start.' },
})

const pageOf = (team: SpecsTeam, shop: BasketShop, number: number) => `${specsPaths.project(team.orgSlug, shop.project.key)}/differences/${number}`
const difference = (page: Page) => page.locator('[data-difference-page]')
const openDifference = (page: Page, team: SpecsTeam, shop: BasketShop, number = 1) => openShown(page, team, pageOf(team, shop, number), page.locator('[data-difference-sides]').first())
const side = (page: Page, kind: 'requirement' | 'design' | 'code') => page.locator(`[data-difference-side="${kind}"]`)
const markedIn = (page: Page, kind: 'requirement' | 'design' | 'code') => side(page, kind).locator('mark').allTextContents()
const press = (page: Page, answer: 'code_wrong' | 'text_wrong' | 'asked', nth = 0) => page.locator(`[data-difference-press="${answer}"]`).nth(nth)
const turn = (page: Page) => page.locator('[data-difference-turn]')
const result = (page: Page) => page.locator('[data-difference-result]')
const sheet = (page: Page) => page.locator('[data-side-sheet]')
const next = (page: Page) => page.locator('[data-difference-next="after"]')
const states = async (shop: BasketShop, ...numbers: number[]) => Promise.all(numbers.map(async (n) => (await differenceOf(shop, n)).state))
/** How much of the page's own scroller stands below its fold. */
const belowTheFold = (page: Page) => page.locator('main').evaluate((main) => main.scrollHeight - main.clientHeight)

/** The shop with the new screens, and its differences, each found by the check of pull request 214 or by the nightly one. */
async function shopWith(browser: Browser, build: SpecsTeamBuilder, fakeGithub: FakeGithubHelpers, what: (shop: BasketShop) => readonly NewDifference[]) {
  const team = await build(browser, [...TEAM])
  await setNewScreens(team, true)
  const shop = await basketShop(team, fakeGithub, ROLES)
  const all = what(shop)
  await found(shop, all.slice(0, 1), PULL_REQUEST)
  if (all.length > 1) await found(shop, all.slice(1))
  return { team, shop }
}

test('DFT-3: three questions, each answered in another way, with Next; what was decided stands there', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s), between(s), devices(s)])
  const { page } = team.owner
  await page.setViewportSize({ width: 1440, height: 900 })
  await openDifference(page, team, shop)

  // the question, since when, and what each side says with the words that differ
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(QUESTION)
  await expect(turn(page)).toHaveText('Waits for you, 1 of 3')
  await expect(page.locator('[data-difference-since]')).toHaveText(/^The code and the requirement say different things since pull request 214 was merged at .+\.$/)
  expect([await markedIn(page, 'requirement'), await markedIn(page, 'design'), await markedIn(page, 'code')]).toEqual([['90 days'], ['90 days'], ['60']])
  await expect(side(page, 'code')).toHaveAttribute('data-difference-alone', '')
  await expect(page.locator('[data-difference-alone]')).toHaveCount(1)
  await expect(side(page, 'code').locator('[data-difference-chip]')).toHaveText('Differs from both')
  await expect(side(page, 'design').locator('[data-difference-chip]')).toHaveText('Follows the requirement')
  await expect(side(page, 'code')).toContainText('Pull request 214')
  await expect(side(page, 'code')).toContainText('by mia-member, "Smaller basket table"')
  // what the agent thinks stands under the answers and chooses none
  await expect(page.locator('[data-difference-opinion="text"]')).toContainText('What the agent thinks: the requirement. 60 days stands in no document and in no meeting.')
  await expect(page.locator('[data-difference-answer] :is([aria-checked], [aria-pressed="true"], [data-chosen])')).toHaveCount(0)
  await expect(page.locator('[data-difference-answer] h3')).toHaveText([/^The requirement: 90 days/, /^The code: 60 days/, /^Somebody else must say/])
  // all of it is seen without scrolling, in both themes
  expect(await belowTheFold(page)).toBeLessThanOrEqual(0)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })

  // the first: the code is wrong
  await press(page, 'code_wrong').click()
  await expect(result(page)).toContainText('The requirement is right')
  await expect(result(page)).toContainText('You decided this on')
  await expect(result(page)).toContainText('The code has to change.')
  await expect(result(page).getByRole('heading')).toBeFocused()
  await expect(page.locator('[data-difference-press], [data-difference-way]')).toHaveCount(0)
  await expect(turn(page)).toHaveText('Answered, 1 of 3')
  await expectNoSeriousViolations(page)
  await next(page).click()

  // the second is between two texts: the same with other words, and the keys
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(GIFTS)
  await expect(page).toHaveURL(pageOf(team, shop, 2))
  await expect(turn(page)).toHaveText('Waits for you, 2 of 3')
  await expect(page.locator('[data-difference-side]')).toHaveCount(2)
  await expect(page.locator('[data-difference-answers] h2')).toHaveText('Which text is right?')
  await expect(page.locator('[data-difference-alone]')).toHaveCount(0)
  await expect(page.locator('[data-difference-opinion="unsure"]')).toContainText('it cannot tell')
  // a number goes to the answer and gives none
  await page.keyboard.press('2')
  await expect(press(page, 'text_wrong', 1)).toBeFocused()
  await page.keyboard.press('1')
  await expect(press(page, 'text_wrong', 0)).toBeFocused()
  await page.keyboard.press('9')
  await expect(press(page, 'text_wrong', 0)).toBeFocused()
  expect(await states(shop, 2)).toEqual(['open'])
  await page.keyboard.press('2')
  await page.keyboard.press('Enter')
  await expect(result(page)).toContainText('The design is right')
  await expect(result(page)).toContainText('The requirement has to change.')
  // Before leads back to the first, with its answer
  await page.locator('[data-difference-go="before"]').click()
  await expect(turn(page)).toHaveText('Answered, 1 of 3')
  await page.locator('[data-difference-go="after"]').click()
  await expect(turn(page)).toHaveText('Answered, 2 of 3')
  await reloadShown(page, team, result(page))
  await expect(turn(page)).toHaveText('Answered, 2 of 3')
  await next(page).click()

  // the third: twenty lines of code, and a design that says nothing about it
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(DEVICES)
  await expect(side(page, 'design')).toContainText('The design says nothing about it.')
  await expect(side(page, 'code')).toContainText('jobs/devices.ts, lines 1 to 20')
  expect(await markedIn(page, 'code')).toEqual(['false'])
  expect((await side(page, 'code').locator('[data-difference-says]').innerText()).split('\n')).toHaveLength(6)
  // it is not a difference: a reason is asked for, once
  await page.locator('[data-difference-way="not"]').click()
  await expect(page.locator('[data-difference-reason]')).toBeFocused()
  // a number typed into the reason is a number
  await page.keyboard.type('2')
  await expect(page.locator('[data-difference-reason]')).toHaveValue('2')
  await page.locator('[data-difference-reason]').fill('  ')
  await page.locator('[data-difference-not-send]').click()
  await expect(page.locator('[data-difference-not]').getByRole('alert')).toHaveText('Write a few words: without a reason the agent finds it again.')
  await expect(page.locator('[data-difference-reason]')).toBeFocused()
  await expectNoSeriousViolations(page)
  await page.locator('[data-difference-reason]').fill('The test shop has one device.')
  await page.locator('[data-difference-not-send]').click()
  await expect(result(page)).toContainText('It is not a difference')
  await expect(result(page)).toContainText('The test shop has one device.')
  // the last one: no Next, and the way home
  await expect(next(page)).toHaveCount(0)
  await expect(page.locator('[data-difference-home]')).toHaveAttribute('href', specsPaths.project(team.orgSlug, shop.project.key))
  await expect(page.locator('[data-difference-go="after"]')).toHaveAttribute('aria-disabled', 'true')
  expect(await states(shop, 1, 2, 3)).toEqual(['code_wrong', 'text_wrong', 'not_a_difference'])
  expect((await differenceOf(shop, 2)).decision).toMatchObject({ right: 2 })

  // their own answer is taken back beside it, and the question stands there again
  await page.locator('[data-difference-take-back]').click()
  await expect(page.locator('[data-difference-answers]')).toBeVisible()
  await expect(turn(page)).toHaveText('Waits for you, 3 of 3')
  expect(await states(shop, 3)).toEqual(['open'])
})

test('DFT-3: two people at once, somebody else must say, giving it on, a refusal, and answers that take three seconds', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s), between(s), devices(s)])
  const { page } = team.owner
  const eddie = team.people[EDITOR]!
  await openDifference(page, team, shop)
  await openDifference(eddie.page, team, shop)
  await expect(turn(eddie.page)).toHaveText('Waits for Olivia Owner, 1 of 3')

  // the server cannot answer: nothing is done, it says so, and the press can be made again
  const decide = new RegExp(`/differences/1/decide$`)
  team.owner.consoleGuard.allow(/status of (500|409)/)
  eddie.consoleGuard.allow(/status of (500|409)/)
  await page.route(decide, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up' } }) }))
  await press(page, 'code_wrong').click()
  await expect(difference(page).getByRole('alert')).toBeVisible()
  await expect(press(page, 'code_wrong')).toBeEnabled()
  expect(await states(shop, 1)).toEqual(['open'])
  await page.unroute(decide)

  // three seconds: it says that it waits, and more presses do nothing more
  let sent = 0
  await page.route(decide, async (route) => {
    sent += 1
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  const button = press(page, 'code_wrong')
  await button.dblclick()
  await expect(button).toHaveAttribute('aria-busy', 'true')
  await expect(button.getByRole('status')).toHaveCount(1)
  await expect(press(page, 'text_wrong')).toBeDisabled()
  await expect(result(page)).toContainText('The requirement is right', { timeout: 15_000 })
  expect(sent).toBe(1)
  await page.unroute(decide)

  // the other person reads who decided what, without a press and without a button
  await expect(result(eddie.page)).toContainText('Olivia Owner decided this on', soon())
  await expect(eddie.page.locator('[data-difference-press], [data-difference-way], [data-difference-take-back]')).toHaveCount(0)

  // both press at the same time on the second: who is second reads what was decided
  await next(page).click()
  await openDifference(eddie.page, team, shop, 2)
  const second = /\/differences\/2\/decide$/
  await eddie.page.route(second, async (route) => {
    await decideDifference(shop, { answer: 'text_wrong', right: 1 }, 2)
    await route.continue()
  })
  await press(eddie.page, 'text_wrong', 1).click()
  await expect(eddie.page.locator('[data-difference-notice]')).toHaveText('Somebody else was faster, so your answer was not kept. Below stands what was decided.')
  await expect(result(eddie.page)).toContainText('The requirement is right')
  await expect(result(eddie.page)).toContainText('Olivia Owner decided this on')
  expect((await differenceOf(shop, 2)).decision).toMatchObject({ right: 1 })
  await expect(result(page)).toContainText('The requirement is right', soon())

  // the third: somebody else must say. A name is needed, the words are not; Escape leaves it as it was
  await openDifference(page, team, shop, 3)
  await press(page, 'asked').click()
  const form = page.locator('[data-difference-person-form]')
  await expect(form.locator('[data-person-input]')).toBeFocused()
  await form.locator('[data-person-input]').press('Escape')
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await press(page, 'asked').click()
  await form.locator('[data-difference-person-send]').click()
  await expect(form).toContainText('Choose a person.')
  await form.locator('[data-person-input]').fill('Edd')
  await form.locator('[data-person-option]').filter({ hasText: 'Eddie Editor' }).click()
  await form.locator('[data-difference-words]').fill('Did customer service say so?')
  await expectNoSeriousViolations(page)
  await form.locator('[data-difference-person-send]').click()
  await expect(page.locator('[data-difference-asked="other"]')).toContainText('You asked Eddie Editor to say which one is right')
  await expect(turn(page)).toHaveText('Waits for Eddie Editor, 1 of 1')
  // who was asked reads it and answers
  await openDifference(eddie.page, team, shop, 3)
  await expect(eddie.page.locator('[data-difference-asked="me"]')).toContainText('Olivia Owner asks you to say which one is right')
  await expect(eddie.page.locator('[data-difference-asked="me"]')).toContainText('Did customer service say so?')
  await expect(turn(eddie.page)).toHaveText('Waits for you, 1 of 1')
  // not today: it comes back
  await eddie.page.locator('[data-difference-way="later"]').click()
  await expect(eddie.page.locator('[data-difference-later]')).toContainText('You see it again on')
  await eddie.page.locator('[data-difference-way="today"]').click()
  await expect(eddie.page.locator('[data-difference-way="later"]')).toBeVisible()
  // they give it to the owner to look after, and answer all the same
  await expect(eddie.page.locator('[data-difference-responsible]')).toHaveText('Olivia Owner looks after it.')
  await eddie.page.locator('[data-difference-way="handOver"]').click()
  const give = eddie.page.locator('[data-difference-hand-over]')
  await give.locator('[data-person-input]').fill('Eddie')
  await give.locator('[data-person-option]').first().click()
  await give.locator('[data-difference-person-send]').click()
  await expect(eddie.page.locator('[data-difference-given="me"]')).toContainText('You took it (')
  await expect(eddie.page.locator('[data-difference-responsible]')).toHaveCount(0)
  await press(eddie.page, 'text_wrong').click()
  await expect(result(eddie.page)).toContainText('The code is right')
  await expect(result(page)).toContainText('Eddie Editor decided this on', soon())
  // somebody else's answer is opened again from the menu of the page, not beside it
  await expect(page.locator('[data-difference-take-back]')).toHaveCount(0)
  await page.locator('[data-page-bar-menu]').click()
  await page.getByRole('menuitem', { name: 'Open the question again' }).click()
  await expect(page.locator('[data-difference-answers]')).toBeVisible()
  await expect(eddie.page.locator('[data-difference-answers]')).toBeVisible(soon())
})

test('DFT-3: a Viewer reads it; it ends by itself while it is open, and in a second tab; code that somebody may not see', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s)])
  const { page: viewer } = team.people[VIEWER]!
  await openDifference(viewer, team, shop)
  await expect(viewer.locator('[data-difference-side]')).toHaveCount(3)
  await expect(viewer.locator('[data-difference-press], [data-difference-way]')).toHaveCount(0)
  const who = viewer.locator('[data-difference-who-can]')
  await expect(who).toContainText('You can read this question, but not answer it.')
  await expect(viewer.locator('[data-difference-responsible]')).toHaveText('Olivia Owner is asked first, because the drift checks of this project run in their name.')
  await expect(who).toContainText('can answer it.')
  await expectNoSeriousViolations(viewer)

  // who may edit documents and not make work for others sees which answer they cannot give, and who can
  const eddie = team.people[EDITOR]!.page
  const get = /\/api\/.*\/differences\/1$/
  await eddie.route(get, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as Difference
    const places = body.places.map((p) => (p.kind === 'code' ? { ...p, readable: false, says: null, value: null, code: null, since: null, by: null } : p))
    await route.fulfill({ response: answer, json: { ...body, places, pullRequest: null, may: { ...body.may, codeWrong: false } } })
  })
  await openDifference(eddie, team, shop)
  await expect(side(eddie, 'code')).toContainText('It is in the code of a repository that you cannot open.')
  await expect(side(eddie, 'code').locator('a, mark')).toHaveCount(0)
  await expect(press(eddie, 'code_wrong')).toBeDisabled()
  await expect(eddie.locator('[data-difference-answer="code_wrong"]')).toContainText('Editors, Admins and Owners of the project can.')
  await expect(press(eddie, 'text_wrong')).toBeEnabled()
  await expectNoSeriousViolations(eddie)
  await eddie.unroute(get)

  // two tabs show the same; a push that puts the code right ends it in both
  const { page } = team.owner
  await openDifference(page, team, shop)
  const tab = await page.context().newPage()
  await openShown(tab, team, pageOf(team, shop, 1), tab.locator('[data-difference-answers]'))
  await shop.push({ [BASKET_JOB]: basketJob(90) }, 'Keep baskets for 90 days')
  for (const one of [page, tab, viewer]) {
    await expect(result(one)).toContainText('Both sides say the same now', soon(60_000))
    await expect(result(one)).toContainText(shop.commit.slice(0, 7))
    await expect(one.locator('[data-difference-press], [data-difference-way]')).toHaveCount(0)
  }
  await expect(turn(page)).toHaveText(/^Ended/)
  await tab.close()
  // a difference that is not there
  team.owner.consoleGuard.allow(/differences\/77$/)
  await openShown(page, team, pageOf(team, shop, 77), page.getByRole('heading', { level: 1 }))
  await expect(difference(page)).toHaveCount(0)
})

test('DFT-3: the place of a side opens beside the page, and the question beside a document', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s), devices(s)])
  const { page } = team.owner
  await page.setViewportSize({ width: 1440, height: 900 })
  await openDifference(page, team, shop)
  // the requirement, with its sentence marked, and what the others say above it
  await side(page, 'requirement').click()
  await expect(sheet(page).locator('[data-difference-place="requirement"]')).toContainText('THE SYSTEM SHALL show the same basket on every device')
  await expect(sheet(page).locator('[data-difference-others]')).toContainText('const KEEP_DAYS = 60')
  await expect(sheet(page).locator('.spec-finding-words, [data-passage] mark, mark').filter({ hasText: /90 days/ }).first()).toBeInViewport()
  await expectNoSeriousViolations(page)
  await reloadShown(page, team, sheet(page).locator('[data-difference-place="requirement"]'))
  // Escape closes it and leaves the focus on the card; the code is the next one, with the keyboard
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await side(page, 'code').locator('[data-difference-open]').press('Enter')
  const code = sheet(page).locator('[data-difference-place="code"]')
  await expect(code.locator('[data-difference-code]')).toHaveText('const KEEP_DAYS = 60')
  await expect(code.locator('[data-difference-host]')).toHaveAttribute('href', new RegExp(`${shop.commit}.*clear-baskets\\.ts`))
  await page.keyboard.press('Escape')
  await expect(side(page, 'code').locator('[data-difference-open]')).toBeFocused()

  // all twenty lines stand in the sheet
  await openDifference(page, team, shop, 2)
  await side(page, 'code').locator('[data-difference-open]').click()
  await expect(sheet(page).locator('[data-difference-code]')).toHaveText(LINES)

  // beside the document: from the comment to the question, and the answer there takes the mark away
  await openPage(page, team, shop, 'requirements')
  await expect.poll(() => chipsInText(page), soon()).toEqual(['Differs, 1 of 2', 'Differs, 2 of 2'])
  await openPanel(page, 'comments')
  await cards(page).locator('[data-open-difference="1"]').click()
  await expect(sheet(page).getByRole('heading', { name: QUESTION })).toBeVisible()
  await expect(sheet(page).locator('[data-difference-side]')).toHaveCount(3)
  await expect(page).toHaveURL(/[?&]sheet=difference(:|%3A)1/)
  await expectNoSeriousViolations(page)
  await sheet(page).locator('[data-difference-press="code_wrong"]').click()
  await expect(sheet(page).locator('[data-difference-result]')).toContainText('The requirement is right')
  await expect.poll(() => chipsInText(page), soon()).toEqual(['Differs, 1 of 1'])
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
})

test('DFT-3: a phone, a narrow window and one that is enlarged to 200 %', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s), devices(s)])
  const { page } = team.owner
  for (const [width, height] of [[390, 844], [320, 700], [720, 450], [1280, 800]] as const) {
    await page.setViewportSize({ width, height })
    for (const number of [1, 2]) {
      await openDifference(page, team, shop, number)
      await expect(page.locator('[data-difference-answers]')).toBeVisible()
      expect(await sideways(page), `${width} px, difference ${number}`).toBeLessThanOrEqual(0)
      await expectNoSeriousViolations(page)
      if (width >= 700) continue
      // under each other in the order of the picture: the sides, then the answers
      const tops = await page.locator('[data-difference-side], [data-difference-answer], [data-difference-opinion]').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().top))
      expect(tops).toEqual([...tops].sort((a, b) => a - b))
      expect(new Set(tops).size).toBe(tops.length)
      for (const button of await difference(page).locator('button:visible, a[data-difference-next]:visible').all()) expect((await button.boundingBox())!.height, await button.innerText()).toBeGreaterThanOrEqual(44)
    }
  }
  // by thumb: the place, back, and the answer
  await page.setViewportSize({ width: 390, height: 844 })
  await openDifference(page, team, shop)
  await side(page, 'code').click()
  await expect(sheet(page).locator('[data-difference-code]')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.goBack()
  await expect(sheet(page)).toHaveCount(0)
  await press(page, 'text_wrong').click()
  await expect(result(page)).toContainText('The code is right')
  await expect(result(page).getByRole('heading')).toBeInViewport()
})

// ── what follows from an answer (DFT-4) ─────────────────────────────────────

const follows = (page: Page, answer: 'code_wrong' | 'text_wrong') => page.locator(`[data-difference-answer="${answer}"] [data-difference-follows]`)
const runDialog = (page: Page) => page.locator('dialog[data-settings-dialog="run-in-cloud"]')
const cowork = (page: Page) => page.locator('[data-difference-cowork]')
const changes = (page: Page) => page.locator('[data-difference-changes]')
const itemOf = (shop: BasketShop, key: string) => clientOf(shop.team).call('specs.workItems.get', { params: { orgId: shop.team.orgId, key }, query: { include: 'brief' } })
const itemsOf = async (shop: BasketShop) => (await clientOf(shop.team).call('specs.workItems.list', { params: { orgId: shop.team.orgId, projectId: shop.project.id }, query: {} })).items

test('DFT-4: Fix the code makes a bug with everything in it; it is taken back, done again, closed without a fix, and ended by the push', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s)])
  const { page } = team.owner
  await page.setViewportSize({ width: 1440, height: 900 })
  await openDifference(page, team, shop)
  await expect(follows(page, 'code_wrong')).toHaveText('Makes a bug for the code that holds what each side says. Nobody has it yet. A test for 90 days is drafted.')
  await expect(follows(page, 'text_wrong')).toHaveText('The agent suggests the change in the requirement and the design, and in the other documents and tests that say the same. Nothing changes until somebody accepts it.')
  await wellMade(page)

  // one press: the bug, and the draft of its test
  await press(page, 'code_wrong').click()
  const made = result(page).locator('[data-difference-item]')
  await expect(made).toHaveText(/^The bug for it: SHOP-1 .+ \(Backlog\)$/)
  await expect(result(page).locator('[data-difference-test]')).toHaveText(/^The draft of a test for it: TC-1 .+/)
  await wellMade(page)
  const item = await itemOf(shop, 'SHOP-1')
  expect(item).toMatchObject({ type: 'bug', status: 'backlog' })
  // the question, what is right and what the code says, the repository, the file, the line, the commit, the criterion, and who decided: in the bug, and in the agent's brief
  for (const word of [QUESTION, REQUIREMENT, 'const KEEP_DAYS = 60', shop.repository.fullName, BASKET_JOB, 'line 5', shop.commit.slice(0, 7), 'Olivia Owner']) {
    expect(item.description.purpose, word).toContain(word)
    expect(item.brief, word).toContain(word)
  }
  expect(item.brief).toContain('1.2')
  expect(item.description.acceptance.join('\n')).toContain('90 days')
  // the link opens it, and the way back shows the same
  await made.getByRole('link').click()
  await expect(page.locator('[data-item-title]').first()).toContainText(QUESTION, { timeout: 30_000 })
  await page.goBack()
  await expect(made).toBeVisible({ timeout: 30_000 })

  // taken back: the bug is canceled, and the same answer takes it up again
  await page.locator('[data-difference-take-back]').click()
  await expect(follows(page, 'code_wrong')).toHaveText(/^Takes the bug SHOP-1 up again\. A test for 90 days is drafted\.$/)
  expect((await itemOf(shop, 'SHOP-1')).status).toBe('canceled')
  await press(page, 'code_wrong').click()
  await expect(made).toContainText('SHOP-1')
  await expect(made).toContainText('(Backlog)')
  expect(await itemsOf(shop)).toHaveLength(1)

  // closed without a fix, by somebody else: the question is there again on the page that is open, and says why
  await clientOf(team).call('specs.workItems.cancel', { params: { orgId: team.orgId, key: 'SHOP-1' }, body: {} })
  await expect(page.locator('[data-difference-again="item"]')).toContainText('It is open again: the bug for it was closed, and the sides still say different things', soon())
  await expect(press(page, 'code_wrong')).toBeVisible()
  await wellMade(page)

  // the push that puts it right ends it, whoever still has the bug
  await press(page, 'code_wrong').click()
  await expect(made).toContainText('(Backlog)')
  await shop.push({ [BASKET_JOB]: basketJob(90) }, 'Keep a basket for 90 days')
  await expect(result(page)).toContainText('Both sides say the same now', soon(60_000))
  await expect(made).toHaveText(/^The bug for it is still open: SHOP-1 /)
  expect(await states(shop, 1)).toEqual(['gone'])
})

const LETTERS = 'jobs/letters.ts'
/** What was decided before about the same mistake, as the page says it beside the question. */
const before = (page: Page) => page.locator('[data-difference-before]')

test('QAL-2: one mistake of the code has one bug: beside a second passage it is the same question, a second difference adds to the bug, and the bug of an open point is planned in it', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const requirement = (s: BasketShop) => basketDifference(s).passages.slice(0, 1)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s, { passages: requirement(s) })])
  const { page } = team.owner
  const at = { orgId: team.orgId, projectId: shop.project.id }
  await page.setViewportSize({ width: 1440, height: 900 })

  await test.step('the check of the design finds the same line: no second question, the page has three sides', async () => {
    expect(await found(shop, [basketDifference(shop, { question: 'What does the design say?', passages: basketDifference(shop).passages.slice(1) })])).toMatchObject([{ is: 'known', number: 1 }])
    await openDifference(page, team, shop)
    for (const kind of ['requirement', 'design', 'code'] as const) await expect(side(page, kind)).toHaveCount(1)
    await expect(before(page)).toHaveCount(0)
    await wellMade(page)
  })

  await test.step('somebody decided at an open point that the line has to change: the page says it before the press, and the bug is planned with the answer', async () => {
    const owner = clientOf(team)
    const made = (await owner.call('specs.openPoints.create', { params: at, body: { kind: 'oddity', title: 'The night job counts sixty days', code: [{ path: BASKET_JOB, lineFrom: 5, lineTo: 5 }] } }, { idempotencyKey: `odd-${Date.now()}` })).point
    await owner.call('specs.openPoints.decide', { params: { ...at, number: made.number }, body: { outcome: 'fix', right: 'A saved basket is kept for 90 days', reason: 'The terms of the shop', updatedAt: made.updatedAt } }, { idempotencyKey: `fix-${Date.now()}` })
    await openDifference(page, team, shop)
    await expect(before(page)).toHaveText('It was decided before that the code has to change here: OP-1, BUG-1')
    await expect(follows(page, 'code_wrong')).toHaveText('Makes a bug for the code that holds what each side says. Nobody has it yet. BUG-1 is about the same lines: it is planned there too, and is resolved with it. A test for 90 days is drafted.')
    await expect(follows(page, 'text_wrong')).not.toContainText('BUG-1')
    await wellMade(page)
    await press(page, 'code_wrong').click()
    await expect(result(page).locator('[data-difference-item]')).toHaveText(/^The bug for it: SHOP-1 .+ \(Backlog\)$/)
    await expect.poll(async () => (await itemOf(shop, 'SHOP-1')).status).toBe('backlog')
    const { fix } = (await owner.call('specs.openPoints.get', { params: { ...at, number: made.number } })).point
    expect(fix?.bug).toMatchObject({ key: 'BUG-1', status: 'planned' })
  })

  await test.step('the same value in another file: the second difference says what it adds to, and makes no second bug', async () => {
    const letters = 'export const LETTER_DAYS = 60\n'
    await shop.push({ [LETTERS]: letters }, 'The letter goes with the basket')
    expect(await found(shop, [basketDifference(shop, { question: 'When is the letter sent?', passages: requirement(shop), code: [{ path: LETTERS, text: letters, line: 'export const LETTER_DAYS = 60', value: '60 days' }] })])).toMatchObject([{ is: 'new', number: 2 }])
    await openDifference(page, team, shop, 2)
    await expect(before(page)).toContainText('Difference 1')
    await expect(before(page)).toContainText('SHOP-1')
    await expect(follows(page, 'code_wrong')).toContainText('Adds it to SHOP-1, the bug of difference 1: whoever repairs one has repaired both.')
    await wellMade(page)
    await page.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await page.setViewportSize({ width: 1440, height: 900 })
    // the way to the other one, and back
    await before(page).getByRole('link', { name: 'Difference 1' }).click()
    await expect(page).toHaveURL(/\/differences\/1$/)
    await page.goBack()
    await press(page, 'code_wrong').click()
    await expect(result(page).locator('[data-difference-item]')).toContainText('SHOP-1')
    expect(await itemsOf(shop)).toHaveLength(1)
  })

  await test.step('one answer is taken back: the bug stays for the other one; the last one takes it along and leaves the bug of the open point', async () => {
    await page.locator('[data-difference-take-back]').click()
    await expect(press(page, 'code_wrong')).toBeVisible()
    expect((await itemOf(shop, 'SHOP-1')).status).toBe('backlog')
    await openDifference(page, team, shop)
    await page.locator('[data-difference-take-back]').click()
    await expect(press(page, 'code_wrong')).toBeVisible()
    expect((await itemOf(shop, 'SHOP-1')).status).toBe('canceled')
    await expect(before(page)).toContainText('BUG-1')
    expect((await clientOf(team).call('specs.openPoints.get', { params: { ...at, number: 1 } })).point.fix?.bug).toMatchObject({ key: 'BUG-1', status: 'unresolved' })
  })
})

test('QAL-2: five sides of which four agree in their own words: only the code differs, the design that says more has nothing to change; three things said', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const [FIRST, SECOND] = ['THE SYSTEM SHALL send a letter when a premium is more than 28 days late', 'THE SYSTEM SHALL write to the member from the 29th day on']
  const [LETTERS_TWO, SHORT, OTHER] = ['The member gets two letters from more than 28 days late.', 'A premium is late after 28 days.', 'The office calls after 30 days.']
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, () => [])
  await seedDocuments(team, [
    { document: shop.requirements, markdown: `# Late premiums\n\n## Requirements\n\n### Requirement 1: Letters\n\n#### Acceptance Criteria\n\n1. ${FIRST}\n2. ${SECOND}\n` },
    { document: shop.design, markdown: `# Late premiums\n\n## Letters\n\n${LETTERS_TWO}\n\n## Premiums\n\n${SHORT}\n\n## Calls\n\n${OTHER}\n` },
  ])
  await shop.push({ [BASKET_JOB]: basketJob(35) }, 'Letters go out later')
  const code = [{ path: BASKET_JOB, text: basketJob(35), line: 'const KEEP_DAYS = 35', value: '35 days' }]
  const texts = [
    { documentId: shop.requirements, anchor: '1.1', says: FIRST, value: 'more than 28 days late' },
    { documentId: shop.requirements, anchor: '1.2', says: SECOND, value: 'from the 29th day on' },
    { documentId: shop.design, anchor: 'Letters', says: LETTERS_TWO, value: 'two letters from more than 28 days late' },
    { documentId: shop.design, anchor: 'Premiums', says: SHORT, value: '28 days' },
  ]
  expect(await found(shop, [{ question: 'When does the member get a letter?', passages: texts, code }])).toMatchObject([{ is: 'new', number: 1 }])
  const { page } = team.owner
  const chips = () => page.locator('[data-difference-side]').evaluateAll((all) => all.map((one) => [one.getAttribute('data-difference-side'), ...[...one.querySelectorAll('[data-difference-chip]')].map((c) => c.textContent)]))
  await page.setViewportSize({ width: 1440, height: 900 })

  await test.step('one of five differs, and the words that differ are marked in each', async () => {
    await openDifference(page, team, shop)
    expect(await chips()).toEqual([['requirement'], ['requirement', 'Follows the requirement'], ['design', 'Follows the requirement'], ['design', 'Follows the requirement'], ['code', 'Differs from all the others']])
    expect(await markedIn(page, 'design')).toEqual(['28 days', '28 days'])
    expect(await markedIn(page, 'code')).toEqual(['35'])
    // two answers: the documents, or the code
    await expect(page.locator('[data-difference-press="code_wrong"], [data-difference-press="text_wrong"]')).toHaveCount(2)
    await wellMade(page)
    await page.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  await test.step('the code is wrong: no document has to change, and no mark stays in one', async () => {
    await expect.poll(async () => (await state(shop, shop.design)).map(([status]) => status), soon()).toEqual(['open', 'open'])
    await press(page, 'code_wrong').click()
    await expect(result(page)).toBeVisible()
    const decided = await differenceOf(shop)
    expect([decided.state, decided.changes, decided.item !== null]).toEqual(['code_wrong', null, true])
    for (const document of [shop.requirements, shop.design]) await expect.poll(async () => (await state(shop, document)).map(([status]) => status), soon()).toEqual(['resolved', 'resolved'])
  })

  await test.step('the push that repairs the code ends it', async () => {
    await shop.push({ [BASKET_JOB]: basketJob(28) }, 'Letters go out on time')
    await expect.poll(async () => (await differenceOf(shop)).state, soon(60_000)).toBe('gone')
  })

  await test.step('three things are said: only those that stand alone differ from all the others', async () => {
    await shop.push({ 'jobs/calls.ts': 'export const CALL_DAYS = 45\n' }, 'Calls')
    const passages = [texts[0]!, texts[2]!, { documentId: shop.design, anchor: 'Calls', says: OTHER, value: '30 days' }]
    expect(await found(shop, [{ question: 'When does the office call?', passages, code: [{ path: 'jobs/calls.ts', text: 'export const CALL_DAYS = 45\n', line: 'export const CALL_DAYS = 45', value: '45 days' }] }])).toMatchObject([{ is: 'new', number: 2 }])
    await openDifference(page, team, shop, 2)
    expect(await chips()).toEqual([['requirement'], ['design', 'Follows the requirement'], ['design', 'Differs from all the others'], ['code', 'Differs from all the others']])
    await wellMade(page)
  })
})

test('DFT-4: Send it to Cowork now opens the start of a run with one press; who may not start one asks somebody; slow and refused answers', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s), devices(s)])
  const { page } = team.owner
  await openDifference(page, team, shop)
  await expect(cowork(page)).toHaveText('Send it to Cowork now')

  // three seconds: it says that it waits, and a second press does nothing more
  let sent = 0
  const decide = /\/differences\/1\/decide$/
  await page.route(decide, async (route) => {
    sent += 1
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  await cowork(page).dblclick()
  await expect(cowork(page)).toHaveAttribute('aria-busy', 'true')
  await expect(press(page, 'code_wrong')).toBeDisabled()
  await expect(runDialog(page)).toBeVisible({ timeout: 30_000 })
  expect(sent).toBe(1)
  await page.unroute(decide)
  await expect(runDialog(page).getByRole('heading').first()).toHaveText('Run SHOP-1 in the cloud')
  await expect(runDialog(page).locator('[data-run-field="repository"]')).toHaveValue(shop.repository.id)
  await wellMade(page)
  // closed: it is decided, nothing runs, and the focus is at what was decided
  await page.keyboard.press('Escape')
  await expect(runDialog(page)).toHaveCount(0)
  await expect(result(page).getByRole('heading')).toBeFocused()
  await expect(result(page).locator('[data-difference-item]')).toContainText('SHOP-1')
  expect((await clientOf(team).call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: 'SHOP-1' }, query: {} })).runs).toEqual([])

  // somebody who may not start a run sends it too: those who may are asked, on the bug
  const eddie = team.people[EDITOR]!
  const get = /\/api\/.*\/differences\/2$/
  await eddie.page.route(get, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as Difference
    await route.fulfill({ response: answer, json: { ...body, plan: body.plan && { ...body.plan, start: 'ask' } } })
  })
  await openDifference(eddie.page, team, shop, 2)
  await expect(eddie.page.locator('[data-difference-asks-to-start]')).toHaveText('You may not start Cowork yourself. "Send it to Cowork" asks somebody who may.')
  await expect(cowork(eddie.page)).toHaveText('Send it to Cowork')
  await wellMade(eddie.page)
  await cowork(eddie.page).click()
  await expect(result(eddie.page).locator('[data-difference-sent="asked"]')).toHaveText('Somebody who may start Cowork was asked to start it.')
  await expect(runDialog(eddie.page)).toHaveCount(0)
  const told = async () => (await clientOf(team).call('me.notifications.list', { query: { limit: 20 } })).items.filter((n) => n.type === 'specs.work_item.start_asked')
  await expect.poll(async () => (await told()).length, soon()).toBe(1)
  await eddie.page.unroute(get)
})

test('DFT-4: a question with the person and the words written beforehand, sent and taken back', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s)])
  const eddie = team.people[EDITOR]!.page
  await openDifference(eddie, team, shop)
  // Olivia wrote the requirement
  await expect(eddie.locator('[data-difference-answer="asked"]')).toContainText('Ask Olivia Owner?')
  await press(eddie, 'asked').click()
  const form = eddie.locator('[data-difference-person-form]')
  await expect(form).toContainText('Olivia Owner')
  await expect(form.locator('[data-difference-words]')).toHaveValue(`${QUESTION} The requirement, the design, and the code say different things. Which one is right?`)
  await wellMade(eddie)
  await form.locator('[data-difference-person-send]').click()
  await expect(eddie.locator('[data-difference-asked="other"]')).toContainText('You asked Olivia Owner to say which one is right')
  await expect(eddie.locator('[data-difference-asked="other"]')).toBeFocused()
  expect(await differenceOf(shop)).toMatchObject({ state: 'asked', asked: { person: { userId: team.owner.userId }, words: expect.stringContaining('Which one is right?') } })
  await reloadShown(eddie, team, eddie.locator('[data-difference-asked="other"]'))
  await eddie.locator('[data-difference-take-back]').click()
  await expect(eddie.locator('[data-difference-asked]')).toHaveCount(0)
  expect(await states(shop, 1)).toEqual(['open'])
})

test('DFT-4: the agent cannot suggest: the page says why, lists the documents, and tries again; on a phone and enlarged', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await shopWith(browser, specsTeam, fakeGithub, (s) => [basketDifference(s)])
  const { page } = team.owner
  await openDifference(page, team, shop)
  // no AI connection in this organisation
  await press(page, 'text_wrong').click()
  await expect(result(page)).toContainText('The code is right')
  await expect(changes(page)).toHaveAttribute('data-difference-changes', 'failed')
  await expect(changes(page).locator('[data-changes-problem]')).toContainText('Change these documents yourself, or try again:')
  await expect(changes(page).locator('[data-changes-document]')).toHaveText(['Saved basket › Requirements', 'Saved basket › Design'])
  for (const [width, height] of [[390, 844], [320, 700], [720, 450], [1280, 800]] as const) {
    await page.setViewportSize({ width, height })
    await wellMade(page)
    if (width < 700) for (const button of await difference(page).locator('button:visible').all()) expect((await button.boundingBox())!.height, await button.innerText()).toBeGreaterThanOrEqual(44)
  }
  const again = page.locator('[data-changes-again]')
  await expect(again).toHaveText('Try again')
  let sent = 0
  await page.route(/\/differences\/1\/work$/, async (route) => {
    sent += 1
    await new Promise((done) => setTimeout(done, 1_000))
    await route.continue()
  })
  await again.dblclick()
  await expect(again).toHaveAttribute('aria-busy', 'true')
  await expect(changes(page).getByRole('heading').first()).toBeFocused({ timeout: 15_000 })
  expect(sent).toBe(1)
  // the documents are there for a person: the link opens the text, which they change; the difference ends by itself
  await changes(page).locator('[data-changes-document="design"] [data-changes-link]').click()
  await expect(editorContent(page)).toContainText(DESIGN, { timeout: 30_000 })
  await page.goBack()
  // a Viewer reads the same, and cannot start it
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, pageOf(team, shop, 1), changes(viewer))
  await expect(changes(viewer).locator('[data-changes-document]')).toHaveCount(2)
  await expect(viewer.locator('[data-changes-again], [data-difference-take-back]')).toHaveCount(0)
  await wellMade(viewer)
})

/** What the model answers to the job: every place it was given that says 90 days says 60. */
function sixtyDays(body: unknown): { content: string } | undefined {
  const text = JSON.stringify((body as { messages?: unknown })?.messages ?? [])
  if (!text.includes('difference-changes')) return undefined
  const prompt = (JSON.parse(text) as Array<{ role?: string; content?: unknown }>).flatMap((m) => (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((c: { text?: string }) => c.text ?? '') : [])).join('\n')
  const places = [...prompt.matchAll(/\[place (\d+)\][^\n]*\n([\s\S]*?)\n\[end of place \1\]/g)].flatMap((m) => (/90/.test(m[2]!) ? [{ place: Number(m[1]), text: m[2]!.replace(/90/g, '60') }] : []))
  return { content: ['These places say the old thing.', '', '```difference-changes', JSON.stringify({ places, left: [] }), '```'].join('\n') }
}

test.describe('DFT-4 with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  const withAgent = async (browser: Browser, build: SpecsTeamBuilder, fakeGithub: FakeGithubHelpers, scriptedModel: StartScriptedModel) => {
    const model = await scriptedModel(sixtyDays, { reply: 'ok' })
    const both = await shopWith(browser, build, fakeGithub, (s) => [basketDifference(s)])
    // runner containers coming and going make Chromium fail requests in flight
    both.team.owner.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(both.team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(both.team, model)
    return both
  }

  test('Change the documents: the agent suggests it in both and in the test, nothing changes by itself, and it ends with the last accepted one', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
    test.setTimeout(600_000)
    const { team, shop } = await withAgent(browser, specsTeam, fakeGithub, scriptedModel)
    const { page } = team.owner
    const client = clientOf(team)
    const { testCase } = await client.call('specs.testCases.create', { params: { orgId: team.orgId, projectId: shop.project.id }, body: { title: 'A saved basket goes', steps: [{ action: 'Leave a saved basket for 90 days', expected: 'It is empty' }] } as never })
    await page.setViewportSize({ width: 1440, height: 900 })
    await openDifference(page, team, shop)
    await press(page, 'text_wrong').click()
    await expect(changes(page)).toHaveAttribute('data-difference-changes', 'writing')
    await wellMade(page)
    // it comes to the page that is open
    const started = Date.now()
    await expect(changes(page)).toHaveAttribute('data-difference-changes', 'written', { timeout: 300_000 })
    console.log(`[dft-4] the suggestions stood on the open page ${Math.round((Date.now() - started) / 1000)} s after the answer`)
    await expect(changes(page).locator('[data-changes-stand]')).toHaveText('2 suggestions wait for a decision. Nothing changes until somebody accepts them.')
    await expect(changes(page).locator('[data-changes-document]')).toHaveText([/Saved basket › Requirements\s*1 waits/, /Saved basket › Design\s*1 waits/])
    const changed = changes(page).locator('[data-changes-test="TC-1"]')
    await expect(changed.locator('del')).toHaveText('Leave a saved basket for 90 days')
    await expect(changed.locator('ins')).toHaveText('Leave a saved basket for 60 days')
    expect(await states(shop, 1)).toEqual(['text_wrong'])
    await wellMade(page)

    // the test is taken over with one press, and only once
    await changed.locator('[data-changes-take]').dblclick()
    await expect(changed).toHaveAttribute('data-test-state', 'taken')
    await expect(changed).toBeFocused()
    expect((await client.call('specs.testCases.get', { params: { orgId: team.orgId, caseId: testCase.id } })).testCase.steps[0]!.action).toBe('Leave a saved basket for 60 days')

    // each document opens at its suggestion, and a person accepts it there
    for (const kind of ['requirements', 'design'] as const) {
      await changes(page).locator(`[data-changes-document="${kind}"] [data-changes-link]`).click()
      const card = page.locator('[data-suggestions-pending] > li').first()
      await expect(card).toContainText('60', { timeout: 30_000 })
      await card.locator('[data-suggestion-accept]').click()
      await expect(page.locator('[data-suggestions-pending] > li')).toHaveCount(0, { timeout: 15_000 })
      await page.goBack()
      await expect(result(page)).toBeVisible({ timeout: 30_000 })
    }
    await expect(result(page)).toContainText('Both sides say the same now', soon(60_000))
    expect(await states(shop, 1)).toEqual(['gone'])
    await expect(page.locator('[data-difference-alone]')).toHaveCount(0)
    await wellMade(page)
  })

  test('all suggestions rejected: it is open again and says why; the answer can be taken back while the agent writes', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
    test.setTimeout(600_000)
    const { team, shop } = await withAgent(browser, specsTeam, fakeGithub, scriptedModel)
    const { page } = team.owner
    const client = clientOf(team)
    const pending = async () => (await Promise.all([shop.requirements, shop.design].map(async (documentId) => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items))).flat()
    await openDifference(page, team, shop)
    // taken back at once: nothing is suggested
    await press(page, 'text_wrong').click()
    await expect(changes(page)).toHaveAttribute('data-difference-changes', 'writing')
    await page.locator('[data-difference-take-back]').click()
    await expect(press(page, 'text_wrong')).toBeVisible()
    await expect(changes(page)).toHaveCount(0)
    // answered again: now it writes, and a person rejects all of it
    await press(page, 'text_wrong').click()
    await expect(changes(page)).toHaveAttribute('data-difference-changes', 'written', { timeout: 300_000 })
    const waiting = await pending()
    expect(waiting).toHaveLength(2)
    for (const { id } of waiting) await client.call('specs.suggestions.reject', { params: { orgId: team.orgId, suggestionId: id }, body: {} } as never)
    await expect(page.locator('[data-difference-again="suggestions"]')).toContainText('the suggestions for the documents were decided, and the sides still say different things', soon(120_000))
    expect(await states(shop, 1)).toEqual(['open'])
    expect(await pending()).toEqual([])
  })

  test('from the decision to a started run it is two presses', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
    test.setTimeout(600_000)
    const model = await scriptedModel(() => undefined, { reply: 'I looked at it.' })
    const team = await specsTeam(browser, [...TEAM])
    await setNewScreens(team, true)
    const { page } = team.owner
    team.owner.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    try {
      const { workspace, installed, route } = await createReadyWorkspace(page, team.org, { fakeGithub, model }, { repository: 'specs-demo' })
      await startThreadsWithoutAsking(page, route)
      const shop = await basketShop(team, fakeGithub, ROLES, { repository: installed.repositories[0]! })
      await found(shop, [basketDifference(shop)])
      await openDifference(page, team, shop)
      await cowork(page).click()
      await expect(runDialog(page).locator('[data-run-field="workspace"]')).toHaveValue(workspace.id, { timeout: 30_000 })
      await wellMade(page)
      await runDialog(page).locator('[data-run-start]').click()
      await expect(runDialog(page)).toHaveCount(0, { timeout: 60_000 })
      await expect(result(page).locator('[data-difference-sent="started"]')).toHaveText('Cowork works on it now.')
      expect((await clientOf(team).call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: 'SHOP-1' }, query: {} })).runs).toHaveLength(1)
    } finally {
      await page.close()
      await deleteWorkspaces(team.org)
    }
  })
})
