/**
 * DFT on the local stack: what a difference between code and documents looks like to the people of a project. The differences are written
 * down by the platform's own code as an agent's would be (`support/differences.ts`); the marks, the Git host's pushes and what follows from
 * them are the stack's.
 *
 * - DFT-2: a mark on each document, on the exact words, with what the code says, the question and **Open the difference**; it goes when a
 *   person decides or the code agrees again, while the page is open, and comes back with the difference. With the new screens and without them;
 *   a Viewer; a phone; keyboard alone; what a second check finds again makes no second mark.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { BASKET_JOB, basketDifference, basketJob, basketShop, decideDifference, DESIGN, differenceOf, found, marksOn, QUESTION, reopenDifference, REQUIREMENT, type BasketShop } from './support/differences.ts'
import { bar, cards, chipsInText } from './support/findings.ts'
import { editorContent, openDocument } from './support/spec-editor.ts'
import { expect, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const TEAM = [
  { email: EDITOR, orgRole: 'editor' },
  { email: VIEWER, orgRole: 'viewer' },
] as const
const ROLES = { [EDITOR]: 'editor', [VIEWER]: 'viewer' } as const

const soon = (timeout = 30_000) => ({ timeout, intervals: [100, 250, 500] })
const openPage = (page: Page, team: SpecsTeam, shop: BasketShop, kind: 'requirements' | 'design') => openDocument(page, team, shop, kind)
const commentsTab = (page: Page) => page.locator('[data-side-panel-tab="comments"]')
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
  await commentsTab(page).click()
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
  await commentsTab(viewer).click()
  await expect(cards(viewer).first().locator('[data-finding-actions] >> css=button')).toHaveCount(0)
  await cards(viewer).first().locator('[data-open-difference]').press('Enter')
  await expect(viewer).toHaveURL(new RegExp(`${specsPaths.project(team.orgSlug, shop.project.key)}(/.*)?$`))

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
  await bar(page).locator('[data-findings-kind="differs"]').click()
  const open = page.locator('[data-open-difference="1"]').first()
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
  await commentsTab(page).click()
  await page.locator('[data-comment-thread-author]').first().click()
  const thread = page.locator('[data-comment-thread-view]')
  await expect(thread).toContainText('The code says something else: 60 days.')
  await expect(thread.locator('[data-difference-state="open"]')).toBeVisible()
  await expect(thread.locator('[data-open-difference="1"]')).toHaveText('Open the difference')
  await expectNoSeriousViolations(page)
  await thread.locator('[data-open-difference="1"]').press('Enter')
  await expect(page).toHaveURL(new RegExp(`${specsPaths.project(team.orgSlug, shop.project.key)}(/.*)?$`))
})
