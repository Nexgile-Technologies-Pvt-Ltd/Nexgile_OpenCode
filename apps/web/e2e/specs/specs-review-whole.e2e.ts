/**
 * RVW (#1855): the whole way through a review on the local stack, as the plan describes it: a page of 20 criteria with seven findings, three
 * settled with one press each, two answered in the walk, one that is not a problem, one left open. After each step the sentence, the bar, the
 * marks in the text and the list say the same number for each kind, to the person who decides and to a Viewer beside them, who is offered
 * nothing.
 *
 * The same three times: with a mouse, on a phone of 390 pixels with a finger, and with the keyboard alone (F6 to the panel, the arrows to
 * its tab Comments, Tab, Enter).
 */
import type { Locator, Page } from '@playwright/test'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { closeMessages } from '../support/notices.ts'
import { sideways } from '../support/sideways.ts'
import { bar, cardKinds, cards, chipsInText, findingsPage, type FindingsPage } from './support/findings.ts'
import { askAll, begin, choice, question, QUESTIONS } from './support/review-walk.ts'
import { openPanel, SIDE_PANEL } from './support/side-panel.ts'
import { editorContent, openDocument, untilStored } from './support/spec-editor.ts'
import { clientOf, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'

// "Accept at once" is kept for a person: not the one of the other files, which can run at the same time and turn it off
const EDITOR = 'admin@acme.test'
const VIEWER = 'viewer@acme.test'

/** The findings of `findingsPage`, in the order in which they were made. */
const [NUMBERS, SOLD, FAST, DEVICE, GUEST, BOTH_EMPTY, PRICE] = [0, 1, 2, 3, 4, 5, 6]

const soon = (timeout = 15_000) => ({ timeout, intervals: [50, 100, 250] })
const title = (page: Page) => page.locator('[data-findings-title]')
const cardOf = (page: Page, finding: SpecCommentThread | undefined) => page.locator(`[data-finding-card="${finding!.id}"]`)
/** Everything that somebody who only reads must not be offered. */
const OFFERED = '[data-offer-take], [data-offer-main], [data-offers-choose], [data-finding-dismiss], [data-finding-reply], [data-walk-begin], [data-walk-start], [data-comment-check-ask]'

/** Contradicts, missing, unclear: how many are open. */
type Counts = readonly [number, number, number]
const KINDS = ['contradicts', 'missing', 'unclear'] as const

/** What the page says, in each place that says it. */
async function says(page: Page): Promise<Record<string, unknown>> {
  const kinds = await cardKinds(page)
  const chips = await chipsInText(page)
  const words = (await bar(page).count()) > 0 ? ((await bar(page).textContent()) ?? '') : ''
  const sum = (all: readonly string[], kind: string) => all.filter((one) => one.toLowerCase().startsWith(kind)).length
  return {
    sentence: Number(/^\d+/.exec((await title(page).textContent()) ?? '')?.[0] ?? 0),
    list: KINDS.map((kind) => sum(kinds, kind)),
    text: KINDS.map((kind) => sum(chips, kind)),
    bar: KINDS.map((kind) => Number(new RegExp(`(\\d+) ${kind.replace(/s$/, '')}`).exec(words)?.[1] ?? 0)),
  }
}
const all = (counts: Counts) => ({ sentence: counts[0] + counts[1] + counts[2], list: counts, text: counts, bar: counts })

/** One way to use the page: how something is pressed and written. */
interface Way {
  press(what: Locator): Promise<void>
  write(field: Locator, text: string): Promise<void>
}
const mouse: Way = { press: (what) => what.click(), write: (field, text) => field.fill(text) }
const finger: Way = { press: (what) => what.tap(), write: (field, text) => field.fill(text) }
/**
 * Tab until it has the focus, or Shift+Tab when it stands before what has it now: as somebody without a mouse gets there. In a menu it is the
 * arrow.
 */
async function tabTo(page: Page, what: Locator): Promise<void> {
  // what had the focus can have gone with the press before: it goes on by itself, a moment later on a slow computer
  await expect.poll(() => page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body), 'the focus is never lost').toBe(true)
  const isThere = () => what.evaluate((element) => element === document.activeElement).catch(() => false)
  const isInMenu = ((await what.getAttribute('role')) ?? '').startsWith('menuitem')
  const isBefore = await what.evaluate((element) => document.activeElement !== null && (element.compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
  const key = isInMenu ? 'ArrowDown' : isBefore ? 'Shift+Tab' : 'Tab'
  for (let i = 0; i < 60; i++) {
    if (await isThere()) return
    await page.keyboard.press(key)
  }
  throw new Error(`the keyboard does not get to ${String(what)}`)
}
const keyboard = (page: Page): Way => ({
  async press(what) {
    await tabTo(page, what)
    await page.keyboard.press('Enter')
  },
  async write(field, text) {
    await tabTo(page, field)
    await page.keyboard.type(text)
  },
})

/** The walk of the epic. `check` compares the numbers of everybody who has the page open. */
async function wholeWay(team: SpecsTeam, made: FindingsPage, page: Page, way: Way, check: (counts: Counts, step: string) => Promise<void>): Promise<void> {
  await check([2, 3, 2], 'the review')
  // one press settles from here on: kept for the person, chosen in the menu of a card
  await way.press(cards(page).locator('[data-offer-menu]').first())
  await way.press(page.locator('[data-offer-at-once]'))
  await page.keyboard.press('Escape')
  await expect(page.locator('[role="menu"]')).toHaveCount(0)

  for (const [n, counts] of [[FAST, [2, 3, 1]], [PRICE, [2, 3, 0]], [DEVICE, [1, 3, 0]]] as const) {
    await way.press(cardOf(page, made.findings[n]).locator('[data-offer-main]'))
    await check(counts, `settled with one press: ${n}`)
  }
  await untilStored(team, made.documentId, (text) => ['within 2 seconds', 'show the old and the new price beside the item', 'show the same basket on every device'].every((words) => text.includes(words)), 'the three changes')

  // two questions of the walk: the higher number, and an item that is no longer sold
  await way.press(begin(page))
  await expect(question(page)).toHaveText(QUESTIONS[0]!.question)
  await way.press(page.locator('[data-walk-take]'))
  await expect(question(page)).toHaveText(QUESTIONS[2]!.question)
  if (way === mouse || way === finger) await way.press(choice(page, 2))
  else await page.keyboard.press('2')
  await expect(choice(page, 2).locator('input')).toBeChecked()
  await way.press(page.locator('[data-walk-take]'))
  await expect(question(page)).toHaveText(QUESTIONS[3]!.question)
  await way.press(page.locator('[data-walk-stop]'))
  await check([0, 2, 0], 'two answers in the walk')
  await untilStored(team, made.documentId, (text) => text.includes('keep the higher number') && text.includes('take it out and say so'), 'the two answers')

  const card = cardOf(page, made.findings[BOTH_EMPTY])
  await way.press(card.locator('[data-finding-dismiss]'))
  await way.write(card.getByLabel('Why is it not a problem?'), 'Then there is nothing to merge')
  await way.press(card.locator('[data-finding-reason-send]'))
  await check([0, 1, 0], 'not a problem')
  await expect(cardOf(page, made.findings[GUEST])).toBeVisible()

  // what became of each, as it is stored
  const threads = (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: made.documentId }, query: { status: 'all' } })).items
  const of = (n: number) => threads.find((one) => one.id === made.findings[n]!.id)!
  for (const n of [FAST, PRICE, DEVICE, NUMBERS, SOLD]) expect([n, of(n).status, of(n).notAProblem, of(n).suggestion?.status]).toEqual([n, 'resolved', null, 'accepted'])
  expect([of(BOTH_EMPTY).status, of(BOTH_EMPTY).notAProblem !== null, of(BOTH_EMPTY).suggestion]).toEqual(['resolved', true, null])
  expect([of(GUEST).status, of(GUEST).suggestion]).toEqual(['open', null])
}

/** Two people with the page open: who decides, and a Viewer whose numbers follow within two seconds and who is offered nothing. */
async function theTwo(team: SpecsTeam, made: FindingsPage): Promise<{ editor: Page; viewer: Page }> {
  const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]
  for (const page of [editor, viewer]) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openDocument(page, team, made.target, 'requirements')
    await openPanel(page, 'comments')
    await expect(cards(page)).toHaveCount(7)
    await closeMessages(page)
  }
  return { editor, viewer }
}
const TEAM = [{ email: EDITOR, orgRole: 'editor' as const }, { email: VIEWER, orgRole: 'viewer' as const }]
const ROLES = { [EDITOR]: 'editor' as const, [VIEWER]: 'viewer' as const }

const checkFor = (page: Page, viewer: Page) => async (counts: Counts, step: string) => {
  await expect.poll(() => says(page), { message: step, ...soon() }).toEqual(all(counts))
  await expect.poll(() => says(viewer), { message: `${step}, as the Viewer sees it`, ...soon(5_000) }).toEqual(all(counts))
  await expect(viewer.locator(OFFERED), `${step}: a Viewer is offered nothing`).toHaveCount(0)
}

test('RVW: the whole way with a mouse: seven findings, three with one press, two in the walk, one that is no problem, one left', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const made = await findingsPage(team, ROLES, [], { hasOffers: true, isLong: true })
  await askAll(made)
  const { editor, viewer } = await theTwo(team, made)
  await wholeWay(team, made, editor, mouse, checkFor(editor, viewer))
  await expect(title(editor)).toHaveText('1 thing stands in the way of building this.')
  for (const page of [editor, viewer]) await expectNoSeriousViolations(page)
  // a reload says the same, to both
  for (const page of [editor, viewer]) {
    await page.reload()
    await openPanel(page, 'comments')
    await expect.poll(() => says(page), soon(30_000)).toEqual(all([0, 1, 0]))
  }
  await expect(editorContent(viewer)).toContainText('keep the higher number')
})

test('RVW: the whole way on a phone of 390 pixels with a finger', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const made = await findingsPage(team, ROLES, [], { hasOffers: true, isLong: true })
  await askAll(made)
  const { editor, viewer } = await theTwo(team, made)
  const context = await browser.newContext({ storageState: await editor.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: test.info().project.use.baseURL })
  try {
    const phone = await context.newPage()
    await phone.goto(editor.url())
    // the panel lies over the text there, and opens from the bar
    await phone.locator('.frame-bar [data-frame-open]').tap({ timeout: 30_000 })
    await openPanel(phone, 'comments')
    await expect(cards(phone)).toHaveCount(7)
    const check = checkFor(phone, viewer)
    await wholeWay(team, made, phone, finger, async (counts, step) => {
      await check(counts, step)
      expect(await sideways(phone), step).toEqual([])
    })
  } finally {
    await context.close()
  }
})

test('RVW: the whole way with the keyboard alone', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, TEAM)
  const made = await findingsPage(team, ROLES, [], { hasOffers: true, isLong: true })
  await askAll(made)
  const { editor, viewer } = await theTwo(team, made)
  // as after an opening: F6 leads from part to part, to the tabs of the panel, and the arrows from tab to tab
  await editor.reload()
  await expect(editor.locator(SIDE_PANEL)).toBeVisible(soon(30_000))
  const comments = editor.locator('[data-frame-tab="comments"]')
  const isOnATab = () => editor.evaluate(() => document.activeElement?.hasAttribute('data-frame-tab') === true)
  for (let i = 0; i < 8 && !(await isOnATab()); i++) await editor.keyboard.press('F6')
  expect(await isOnATab(), 'F6 gets to the tabs').toBe(true)
  for (let i = 0; i < 4 && (await comments.getAttribute('aria-selected')) !== 'true'; i++) await editor.keyboard.press('ArrowRight')
  await expect(comments).toBeFocused()
  await expect(cards(editor)).toHaveCount(7, soon(30_000))
  await wholeWay(team, made, editor, keyboard(editor), checkFor(editor, viewer))
  await expect.poll(() => editor.evaluate(() => document.activeElement !== null && document.activeElement !== document.body), 'the focus is never lost').toBe(true)
})
