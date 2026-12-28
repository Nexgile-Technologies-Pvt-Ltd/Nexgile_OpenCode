/**
 * RVW-4 on the local stack: one press takes the change that a finding offers, and settles the finding.
 *
 * - Taken it waits as a suggestion, accepted on the same card the finding is settled: two presses, or one for whoever chose "Accept at once"
 *   (the choice is kept). Text, bar, list, a second tab and the other people show the same. Undo opens the finding again and takes the text back.
 * - The settled finding says so, leads to the suggestion in the Suggestions tab, and has the way back.
 * - A Commenter only suggests, a Viewer only reads; two people at the same moment make one suggestion; an approved document says what is needed.
 * - A contradiction can be settled in the other document; words that were changed since are never written over: Write it again asks the agent.
 * - Several at once are one step: one that is refused does not stop the others, and what somebody wrote into since stays.
 * - An answer that takes 3 s, a double press, a server that refuses; by keyboard alone, with the focus on the next finding; phones, 200 % zoom,
 *   contrast in light and dark; nothing of it without the new screens.
 */
import type { Page, Route } from '@playwright/test'
import type { SpecCommentThread, Suggestion } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { sideways } from '../support/sideways.ts'
import { bar, cards, chipsInText, findingsPage, OFFER_THERE, type FindingsPage } from './support/findings.ts'
import { clientOf, expect, setNewScreens, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, lockDocument, openDocument, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { expectPanelOpen, openPanel, showTab } from './support/side-panel.ts'

// "Accept at once" is kept for a person: not the one of the other files, which can run at the same time and turn it off
const EDITOR = 'member@globex.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

/** The findings of `findingsPage`, in the order in which they were made. */
const [NUMBERS, SOLD, FAST, DEVICE, GUEST, BOTH_EMPTY, PRICE] = [0, 1, 2, 3, 4, 5, 6]

const soon = (timeout = 15_000) => ({ timeout, intervals: [20, 50, 100] })
const threadView = (page: Page) => page.locator('[data-comment-thread-view]')
const cardOf = (page: Page, finding: SpecCommentThread | undefined) => page.locator(`[data-finding-card="${finding!.id}"]`)
const said = (page: Page) => page.locator('[data-offers-said]')
const title = (page: Page) => page.locator('[data-findings-title]')
const marked = (page: Page, part: 'insert' | 'delete') => editorContent(page).locator(`.spec-suggest-part[data-suggest-part="${part}"]`).allTextContents().then((texts) => texts.join(''))

async function openPage(page: Page, team: SpecsTeam, { target }: FindingsPage): Promise<void> {
  await openDocument(page, team, target, 'requirements')
  await expect(bar(page)).toBeVisible()
  await openPanel(page, 'comments')
  await expect(cards(page).first()).toBeVisible()
}

const threads = async (team: SpecsTeam, documentId: string) => (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items
const suggestions = async (team: SpecsTeam, documentId: string): Promise<Suggestion[]> => (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items

/** The buttons of the offered changes that are too small, cut off, or outside of the window. */
const cut = (one: Page) =>
  one.locator('[data-offers-said] button, [data-offer-take] button, [data-offer-accept], [data-offer-take-back], [data-offers-choose], [data-offers-choose-all], [data-offers-choosing] button').evaluateAll((buttons) =>
    buttons.flatMap((button) => {
      const box = button.getBoundingClientRect()
      const isThumb = window.matchMedia('(pointer: coarse)').matches
      const least = isThumb ? 44 : 24
      return box.height + 0.5 < least || box.width + 0.5 < least || box.right > window.innerWidth + 0.5 || box.left < 0 || button.scrollWidth > button.clientWidth + 1 ? [`${button.textContent} ${Math.round(box.width)}x${Math.round(box.height)} at ${Math.round(box.left)}`] : []
    }),
  )

/** Accept at once, from the menu of the first card, as the person does. */
async function acceptAtOnce(page: Page): Promise<void> {
  await cards(page).locator('[data-offer-menu]').first().click()
  await page.locator('[data-offer-at-once]').click()
  await expect(page.locator('[data-offer-at-once]')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
}

test('taken, accepted, undone: two presses settle a finding, text, bar, list and the others agree, and the settled finding has the way back', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const other = team.owner.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  const [fast, price] = [made.findings[FAST], made.findings[PRICE]]
  await openPage(page, team, made)
  await openPage(other, team, made)
  await expect(title(page)).toHaveText('7 things stand in the way of building this.')
  await expect(cards(page).locator('[data-offer-main]')).toHaveCount(6)
  await expect(cardOf(page, made.findings[BOTH_EMPTY]).locator('[data-offer-take]'), 'one that offers nothing').toHaveCount(0)

  // one press: a suggestion in the text, and the finding stays open; the focus is on the next finding
  await cardOf(page, fast).getByRole('button', { name: 'Say: within 2 seconds: Unclear, 2 of 2' }).click()
  await expect(said(page)).toContainText('The change waits as a suggestion.')
  await expect(cardOf(page, price)).toBeFocused()
  await expect.poll(() => marked(page, 'insert'), soon()).toBe('within 2 seconds')
  await expect.poll(() => marked(page, 'delete')).toBe('fast enough')
  await expect(cardOf(page, fast)).toContainText('You suggested this change. It waits for a decision.')
  await expect(title(page)).toContainText('7 things')
  expect(await storedMarkdown(team, made.documentId), 'the text is as before').toContain('check the prices fast enough')
  await expect(cardOf(other, fast)).toContainText('Gus Globex Member suggested this change.', soon(2_000))

  // in the middle: a reload and a second tab with the same address
  await page.reload()
  await openPanel(page, 'comments')
  await expect(cardOf(page, fast).locator('[data-offer-accept]')).toBeVisible({ timeout: 30_000 })
  const second = await page.context().newPage()
  await second.goto(page.url())
  await openPanel(second, 'comments')
  await expect(cardOf(second, fast).locator('[data-offer-waits]')).toBeVisible({ timeout: 30_000 })

  // the second press: in the text, and settled everywhere
  await cardOf(page, fast).getByRole('button', { name: 'Accept the change: Unclear, 2 of 2' }).click()
  await expect(said(page)).toContainText('The change is in the text.')
  await expect(cardOf(page, fast)).toHaveCount(0)
  await expect(title(page)).toHaveText('6 things stand in the way of building this.')
  await expect(bar(page)).toContainText('1 unclear')
  for (const one of [page, other, second]) {
    await expect(title(one)).toContainText('6 things', soon(2_000))
    await expect.poll(async () => (await chipsInText(one)).filter((chip) => chip.startsWith('Unclear')), soon()).toEqual(['Unclear, 1 of 1'])
    await expect(editorContent(one)).toContainText('check the prices within 2 seconds')
  }
  await second.close()
  await untilStored(team, made.documentId, (markdown) => markdown.includes('SHALL check the prices within 2 seconds'), 'the change')

  // back: the finding is open again and the text as it was
  await said(page).getByRole('button', { name: 'Undo' }).click()
  await expect(said(page)).toContainText('The change was taken back.')
  await expect(cardOf(page, fast)).toBeFocused()
  await expect(title(page)).toContainText('7 things')
  await expect(title(other)).toContainText('7 things', soon(2_000))
  await untilStored(team, made.documentId, (markdown) => markdown.includes('SHALL check the prices fast enough'), 'the words as they were')
  await expect(said(page).locator('[data-offers-undo]')).toHaveCount(0)
  await said(page).getByRole('button', { name: 'Close this message' }).click()
  await expect(said(page)).toHaveText('')

  // taken and accepted once more, now by the other person; the settled finding names them and leads to the suggestion
  await cardOf(page, fast).locator('[data-offer-main]').click()
  await cardOf(other, fast).locator('[data-offer-accept]').click()
  await expect(cardOf(page, fast)).toHaveCount(0, soon(5_000))
  await page.locator('[data-comments-filter="resolved"]').click()
  await page.locator(`[data-comment-thread-item="${fast!.id}"]`).getByRole('button').click()
  await expect(threadView(page)).toContainText('Resolved by Olivia Owner')
  await expect(threadView(page).locator('[data-offer-settled]')).toContainText('Settled by this change. Show it')
  const [accepted] = (await suggestions(team, made.documentId)).filter((one) => one.status === 'accepted')
  await threadView(page).locator('[data-offer-show]').click()
  const decided = page.locator(`[data-suggestions-decided] [data-suggestion-id="${accepted!.id}"]`)
  await expect(decided).toBeFocused()
  await expect(decided).toHaveAttribute('aria-current', 'true')
  await expect(decided).toContainText('Olivia Owner')

  // Take it back in the thread: open again, with each step in its history
  await openPanel(page, 'comments')
  await threadView(page).locator('[data-offer-take-back]').click()
  await expect(cardOf(page, fast)).toBeVisible()
  await expect(threadView(page).locator('[data-offer-settled]')).toHaveCount(0)
  await expect(threadView(page).locator('[data-offer-main]')).toBeVisible()
  await untilStored(team, made.documentId, (markdown) => markdown.includes('SHALL check the prices fast enough'), 'the words as they were, once more')
  const row = (await threads(team, made.documentId)).find((one) => one.id === fast!.id)!
  expect([row.status, row.suggestion, row.resolvedBy]).toEqual(['open', null, null])

  // rejected, it stays open and can be taken again
  await cardOf(other, fast).locator('[data-finding-open]').click()
  await threadView(other).locator('[data-offer-main]').click()
  await expect(threadView(other).locator('[data-offer-waits]')).toBeVisible()
  const waiting = (await suggestions(team, made.documentId)).find((one) => one.status === 'pending')!
  await clientOf(team).call('specs.suggestions.reject', { params: { orgId: team.orgId, suggestionId: waiting.id }, body: {} })
  await expect(threadView(other).locator('[data-offer-main]')).toBeVisible(soon(5_000))
  await expect(title(other)).toContainText('7 things')
  await expect.poll(() => marked(other, 'insert')).toBe('')
})

test('Accept at once: chosen once it is kept, and one press settles; slow and pressed twice it is one request; refused, the finding is as before', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { page, consoleGuard } = team.people[EDITOR]!
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  const [fast, price, sold] = [made.findings[FAST], made.findings[PRICE], made.findings[SOLD]]
  await openPage(page, team, made)
  // the choice fails: said, and it is as before
  consoleGuard.allow('503')
  const broken = (route: Route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"x"}}' }) : route.continue())
  await page.route(/\/api\/v1\/me$/, broken)
  await cardOf(page, fast).locator('[data-offer-menu]').click()
  const choice = page.locator('[data-offer-at-once]')
  await expect(choice).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('[data-offer-what]')).toHaveText('“fast enough” becomes “within 2 seconds”.')
  await choice.click()
  await expect(choice.getByRole('alert')).toHaveText('Your choice was not saved. Try again.')
  await expect(choice).toHaveAttribute('aria-checked', 'false')
  await page.unroute(/\/api\/v1\/me$/, broken)
  await choice.click()
  await expect(choice).toHaveAttribute('aria-checked', 'true')
  await expect(choice.getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(cardOf(page, fast).locator('[data-offer-menu]')).toBeFocused()

  let sent = 0
  let answer: (route: Route) => Promise<void> = (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"x"}}' })
  await page.route(/\/comment-threads\/take-offers$/, async (route) => {
    sent += 1
    await answer(route)
  })
  await cardOf(page, fast).locator('[data-offer-main]').click()
  await expect(said(page).locator('[data-offers-failed]')).toBeVisible()
  await expect(said(page).locator('[data-offers-undo]')).toHaveCount(0)
  await expect(cardOf(page, fast).locator('[data-offer-main]')).toBeEnabled()
  await expect(cardOf(page, fast).locator('[data-offer-main]')).toBeFocused()
  expect([await suggestions(team, made.documentId), (await threads(team, made.documentId)).filter((one) => one.status === 'open').length]).toEqual([[], 7])

  sent = 0
  answer = async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue()
  }
  const button = cardOf(page, fast).locator('[data-offer-main]')
  await button.dblclick()
  await expect(button).toHaveAttribute('aria-busy', 'true')
  await expect(said(page), 'the message of the last press is gone').toHaveText('')
  await button.click({ force: true })
  await page.keyboard.press('Enter')
  // another finding can be taken meanwhile
  await cardOf(page, sold).locator('[data-offer-main]').click()
  await expect(title(page)).toHaveText('5 things stand in the way of building this.', { timeout: 15_000 })
  expect(sent, 'one request for each finding').toBe(2)
  await untilStored(team, made.documentId, (markdown) => markdown.includes('SHALL check the prices within 2 seconds') && markdown.includes('4. WHEN an item is no longer sold'), 'both changes')
  expect((await suggestions(team, made.documentId)).map((one) => one.status)).toEqual(['accepted', 'accepted'])

  // the choice is the person's: after a reload it is still there, and one press is enough
  answer = (route) => route.continue()
  await page.reload()
  await openPanel(page, 'comments')
  await cardOf(page, price).locator('[data-offer-main]').click({ timeout: 30_000 })
  await expect(said(page)).toContainText('The change is in the text.')
  await expect(title(page)).toHaveText('4 things stand in the way of building this.')
  // and nobody else's
  expect((await clientOf(team).call('me.get', {})).user.acceptsAtOnce).toBe(false)
  expect((await clientOf(team, team.people[EDITOR]).call('me.get', {})).user.acceptsAtOnce).toBe(true)
})

test('who may only suggest: it waits until somebody accepts; a Viewer reads; two at the same moment make one suggestion', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const [editor, commenter, viewer] = [EDITOR, COMMENTER, VIEWER].map((email) => team.people[email]!.page) as [Page, Page, Page]
  const made = await findingsPage(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' }, [], { hasOffers: true })
  const [fast, price, sold] = [made.findings[FAST], made.findings[PRICE], made.findings[SOLD]]
  await openPage(commenter, team, made)
  await openPage(viewer, team, made)
  await openPage(editor, team, made)
  await cardOf(commenter, fast).locator('[data-offer-menu]').click()
  await expect(commenter.locator('[data-offer-what]')).toBeVisible()
  await expect(commenter.locator('[data-offer-at-once]'), 'who may not accept has nothing to choose').toHaveCount(0)
  await commenter.keyboard.press('Escape')
  await cardOf(commenter, fast).locator('[data-offer-main]').click()
  await expect(cardOf(commenter, fast)).toContainText('You suggested this change. It waits for a decision.')
  await expect(cardOf(commenter, fast).locator('[data-offer-accept]')).toHaveCount(0)
  await expect(cardOf(viewer, fast)).toContainText('Mia Member suggested this change. It waits for a decision.', soon(5_000))
  await expect(viewer.locator('[data-offer-take], [data-offer-accept], [data-offer-take-back], [data-offers-choose]')).toHaveCount(0)

  // taken back by who suggested it, and suggested again
  await cardOf(commenter, fast).getByRole('button', { name: 'Take it back: Unclear, 2 of 2' }).click()
  await expect(cardOf(commenter, fast).locator('[data-offer-main]')).toBeVisible()
  await expect(cardOf(editor, fast).locator('[data-offer-main]')).toBeVisible(soon(5_000))
  await cardOf(commenter, fast).locator('[data-offer-main]').click()
  await expect(cardOf(editor, fast)).toContainText('Mia Member suggested this change.', soon(5_000))
  await expect(cardOf(editor, fast).locator('[data-offer-take-back]'), 'it is not theirs').toHaveCount(0)
  await cardOf(editor, fast).locator('[data-offer-accept]').click()
  await expect(cardOf(commenter, fast)).toHaveCount(0, soon(5_000))
  await commenter.locator('[data-comments-filter="resolved"]').click()
  await commenter.locator(`[data-comment-thread-item="${fast!.id}"]`).getByRole('button').click()
  await expect(threadView(commenter).locator('[data-offer-settled]')).toBeVisible()
  await expect(threadView(commenter).locator('[data-offer-take-back]'), 'who may not accept may not take an accepted one back').toHaveCount(0)

  // both press at the same moment, on two findings one after the other
  for (const finding of [price, sold]) {
    await Promise.all([editor, commenter].map((page) => cardOf(page, finding).locator('[data-offer-main]').click()))
    for (const page of [editor, commenter]) await expect(cardOf(page, finding).locator('[data-offer-waits]')).toBeVisible()
  }
  const waiting = (await suggestions(team, made.documentId)).filter((one) => one.status === 'pending')
  expect(waiting.map((one) => one.answersThreadId).sort()).toEqual([price!.id, sold!.id].sort())
  await expect.poll(() => marked(editor, 'delete')).toBe('say so beside the item')
})

test('an approved document says what a change needs, and one that waits there does not change it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  const fast = made.findings[FAST]
  await openPage(page, team, made)
  await acceptAtOnce(page)
  await lockDocument(team, made.documentId, 'approved')
  await page.reload()
  await openPanel(page, 'comments')
  const hint = page.locator('[data-offers-approved]')
  await expect(hint).toHaveText('This document is approved. A change waits as a suggestion, and accepting it takes the approval back.', { timeout: 30_000 })
  await expect(cardOf(page, fast).locator('[data-offer-main]')).toHaveAttribute('aria-describedby', (await hint.getAttribute('id'))!)
  await cardOf(page, fast).locator('[data-offer-main]').click()
  await expect(said(page)).toContainText('The change waits as a suggestion.')
  await expect(said(page)).toContainText('It waits, because the document is approved.')
  await expect(cardOf(page, fast).locator('[data-offer-waits]')).toBeVisible()
  await expect(cardOf(page, fast).locator('[data-offer-accept]')).toHaveCount(0)
  expect(await storedMarkdown(team, made.documentId)).toContain('check the prices fast enough')
  await expect(hint, 'it is still approved').toBeVisible()
  // Show it leads to the suggestion in the text
  await cardOf(page, fast).locator('[data-offer-show]').click()
  await expectPanelOpen(page, 'suggestions')
  await expect(editorContent(page).locator('.spec-suggest-part[data-suggest-part="insert"]').first()).toBeInViewport()
})

test('a contradiction is settled in the other document, from the menu; the link leads to its page', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  const numbers = made.findings[NUMBERS]
  await openPage(page, team, made)
  await expect(cardOf(page, numbers).locator('[data-offer-main]')).toHaveText('Use the higher number')
  await cardOf(page, numbers).locator('[data-offer-menu]').click()
  await page.locator('[data-offer-instead]').getByText(`Change Saved basket instead: ${OFFER_THERE.label}`).click()
  await expect(said(page)).toContainText('The change waits as a suggestion.')
  expect([await suggestions(team, made.documentId), (await suggestions(team, made.savedId)).map((one) => [one.beforeText, one.afterText, one.status])]).toEqual([[], [['keep the higher number', 'add the numbers', 'pending']]])
  await expect.poll(() => marked(page, 'insert'), 'nothing in this text').toBe('')

  // a look at it on its own page, which marks it in the text
  const link = cardOf(page, numbers).locator('[data-offer-show]')
  await expect(link).toHaveAttribute('href', /\/s\/saved-basket\/requirements\?suggestion=/)
  await link.click()
  await expect(page).toHaveURL(/\/s\/saved-basket\/requirements/)
  await expect.poll(() => marked(page, 'insert'), soon(30_000)).toBe('add the numbers')
  await page.goBack()
  await openPanel(page, 'comments')
  await cardOf(page, numbers).locator('[data-offer-accept]').click({ timeout: 30_000 })
  await expect(cardOf(page, numbers)).toHaveCount(0)
  await untilStored(team, made.savedId, (markdown) => markdown.includes('WHEN an item is saved twice THE SYSTEM SHALL add the numbers'), 'the change in the other document')
  expect(await storedMarkdown(team, made.documentId)).toContain('SHALL add the numbers')

  // the link of a settled one leads to the decided suggestion there
  await page.locator('[data-comments-filter="resolved"]').click()
  await page.locator(`[data-comment-thread-item="${numbers!.id}"]`).getByRole('button').click()
  await threadView(page).locator('[data-offer-show]').click()
  await expect(page).toHaveURL(/\/s\/saved-basket\/requirements/)
  await expect(page.locator('[data-suggestions-decided] [aria-current="true"]')).toContainText('add the numbers', { timeout: 30_000 })
  await page.goBack()
  await openPanel(page, 'comments')
  await page.locator('[data-comments-filter="resolved"]').click()
  await page.locator(`[data-comment-thread-item="${numbers!.id}"]`).getByRole('button').click({ timeout: 30_000 })
  await threadView(page).locator('[data-offer-take-back]').click()
  await expect(cardOf(page, numbers)).toBeVisible()
  await untilStored(team, made.savedId, (markdown) => markdown.includes('SHALL keep the higher number'), 'the other document as it was')
})

test('text above it was changed: it lands at its words; the words themselves were changed: never written, and Write it again asks the agent', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const other = team.owner.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  const [fast, price] = [made.findings[FAST], made.findings[PRICE]]
  // as a review leaves them: only an agent's change is written again by the agent
  await page.route(/\/comment-threads\?/, async (route) => {
    const response = await route.fetch()
    const json = (await response.json()) as { items: SpecCommentThread[] }
    await route.fulfill({ response, json: { ...json, items: json.items.map((one) => ({ ...one, byAgent: true })) } })
  })
  await openPage(page, team, made)
  await openPage(other, team, made)
  await acceptAtOnce(page)
  await selectText(other, 'put every item of both baskets in the merged one')
  await other.keyboard.type('say what a price is, put every item in the merged one, and check the prices fast')
  await untilStored(team, made.documentId, (markdown) => markdown.includes('and check the prices fast\n'), 'the text above')
  await cardOf(page, price).locator('[data-offer-main]').click()
  await untilStored(team, made.documentId, (markdown) => markdown.includes('1. WHEN a price has changed THE SYSTEM SHALL show the old and the new price beside the item'), 'the change at its words')

  // one letter inside the words, by somebody else, while this person looks at the card
  await expect(cardOf(page, fast).locator('[data-offer-main]')).toHaveText('Say: within 2 seconds')
  await selectText(other, 'enough')
  await other.keyboard.type('and right')
  const again = cardOf(page, fast).locator('[data-offer-again]')
  await expect(again).toHaveText('Write it again', soon(5_000))
  await expect(cardOf(page, fast).locator('[data-offer-main]')).toHaveCount(0)
  await expect(cardOf(other, fast)).toContainText('The words were changed since the review, and the change does not fit them any more.')
  await expect(cardOf(other, fast).locator('[data-offer-take]'), 'a person wrote it for this page').toHaveCount(0)
  await again.click()
  const drawer = page.locator('[data-agent-drawer]')
  await expect(drawer).toBeVisible()
  const question = drawer.locator('[data-chat-question]')
  // without an AI connection the drawer says what to do instead of showing the box
  if (await question.isVisible()) await expect(question).toHaveValue(/check|“fast and right”/)
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(again).toBeFocused()

  // pressed on a page that did not see the change yet: the server writes nothing either
  const refused = await clientOf(team, team.people[EDITOR]).call('specs.offers.take', { params: { orgId: team.orgId, documentId: made.documentId }, body: { threadIds: [fast!.id], accept: true } })
  expect(refused.items[0]).toMatchObject({ state: 'refused', reason: 'changed', suggestionId: null })
  expect(await storedMarkdown(team, made.documentId)).not.toContain('within 2 seconds')
})

test('several at once are one step: one that is refused does not stop the others, Undo takes back all but what somebody wrote into', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const other = team.owner.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  await openPage(page, team, made)
  await acceptAtOnce(page)
  await page.locator('[data-offers-choose]').click()
  const all = page.locator('[data-offers-choose-all]')
  await expect(all).toHaveText('Choose all 6')
  await expect(all).toBeFocused()
  await expect(cards(page).locator('[data-offer-choice]')).toHaveCount(6)
  await expect(cards(page).locator('[data-finding-actions]')).toHaveCount(0)
  await expect(page.locator('[data-offers-take]')).toBeDisabled()
  await cardOf(page, made.findings[FAST]).getByRole('checkbox', { name: 'Say: within 2 seconds: Unclear, 2 of 2' }).check()
  await expect(page.locator('[data-offers-take]')).toHaveText('Put 1 change into the text')
  // Escape stops, and nothing is chosen the next time
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-offers-choose]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-offer-choice]:checked')).toHaveCount(0)
  await all.click()
  await expect(page.locator('[data-offer-choice]:checked')).toHaveCount(6)

  // while they were being chosen somebody resolved one; this page does not know yet
  team.people[EDITOR]!.consoleGuard.allow('ERR_FAILED')
  await page.route(/\/comment-threads\?/, (route) => route.abort())
  await clientOf(team).call('specs.comments.resolve', { params: { orgId: team.orgId, threadId: made.findings[PRICE]!.id } })
  await page.locator('[data-offers-take]').click()
  await expect(said(page)).toContainText('5 changes are in the text.')
  await expect(said(page)).toContainText('Unclear, 1 of 2: Somebody settled it already.')
  await page.unroute(/\/comment-threads\?/)
  const markdown = await untilStored(team, made.documentId, (text) => text.includes('within 2 seconds'), 'the five changes')
  for (const words of ['SHALL keep the higher number', '4. WHEN an item is no longer sold', 'SHALL show the same basket on every device', 'is not signed in, for at most 30 days, THE SYSTEM']) expect(markdown).toContain(words)
  await expect(page.locator('[data-offers-choosing]')).toHaveCount(0)

  // somebody writes into one of them, then all are undone with one press
  await selectText(other.url().includes('/requirements') ? other : (await openDocument(other, team, made.target, 'requirements'), other), 'within 2 seconds')
  await other.keyboard.type('within 3 seconds')
  await untilStored(team, made.documentId, (text) => text.includes('within 3 seconds'), 'what the other person wrote')
  await said(page).locator('[data-offers-undo]').click()
  await expect(said(page)).toContainText('4 changes were taken back.')
  await expect(said(page)).toContainText('Unclear, 2 of 2: Somebody changed these words since, so they stay as they are.')
  const back = await untilStored(team, made.documentId, (text) => text.includes('SHALL add the numbers'), 'the four taken back')
  expect(back).toContain('within 3 seconds')
  expect(back).not.toContain('no longer sold')
  await expect(title(page)).toHaveText('5 things stand in the way of building this.')
  const rows = await threads(team, made.documentId)
  expect(rows.filter((one) => one.status === 'resolved').map((one) => one.id).sort()).toEqual([made.findings[FAST]!.id, made.findings[PRICE]!.id].sort())
})

test('by keyboard alone: taken with Enter, on to the next, accepted, several with the space bar; the last one leads to the sentence above', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  await openPage(page, team, made)
  const [first, second] = [cards(page).nth(0), cards(page).nth(1)]
  const [firstId, secondId] = [await first.getAttribute('data-finding-card'), await second.getAttribute('data-finding-card')]
  await first.locator('[data-offer-main]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator(`[data-finding-card="${secondId}"]`)).toBeFocused()
  // from the card Tab reaches its button; Shift+Tab goes back to the first card, whose change waits now
  for (let i = 0; i < 8 && !(await page.locator(`[data-finding-card="${secondId}"] [data-offer-menu]`).evaluate((menu) => menu === document.activeElement)); i++) await page.keyboard.press('Tab')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[role="menu"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(`[data-finding-card="${secondId}"] [data-offer-menu]`)).toBeFocused()
  await page.locator(`[data-finding-card="${firstId}"] [data-offer-accept]`).focus()
  await page.keyboard.press('Space')
  await expect(page.locator(`[data-finding-card="${secondId}"]`)).toBeFocused()

  await page.locator('[data-offers-choose]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-offers-choose-all]')).toBeFocused()
  await page.keyboard.press('Tab')
  for (let i = 0; i < 8 && !(await page.evaluate(() => document.activeElement?.hasAttribute('data-offer-choice'))); i++) await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(page.locator('[data-offer-choice]:checked')).toHaveCount(1)
  await page.locator('[data-offers-take]').focus()
  await page.keyboard.press('Enter')
  await expect(said(page)).toContainText('The change waits as a suggestion.')
  await expect(page.locator('[data-finding-card]:focus')).toHaveCount(1)

  // only one is left: after it the focus is on the sentence, which counts none
  const left = (await threads(team, made.documentId)).filter((one) => one.status === 'open' && one.id !== made.findings[SOLD]!.id)
  for (const one of left) await clientOf(team).call('specs.comments.resolve', { params: { orgId: team.orgId, threadId: one.id } })
  await expect(cards(page)).toHaveCount(1, soon(5_000))
  if (await cards(page).locator('[data-offer-main]').count()) await cards(page).locator('[data-offer-main]').press('Enter')
  await cards(page).locator('[data-offer-accept]').press('Enter')
  await expect(cards(page)).toHaveCount(0)
  await expect(said(page)).toContainText('The change is in the text.')
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
})

test('light and dark, 1280 and 1440 pixels, 200 % zoom: nothing is cut, nothing moves sideways', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  await openPage(page, team, made)
  await cardOf(page, made.findings[FAST]).locator('[data-offer-main]').click()
  await expect(said(page)).toContainText('The change waits as a suggestion.')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await cards(page).locator('[data-offer-menu]').first().click()
    await expect(page.locator('[data-offer-at-once]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await page.locator('[data-offers-choose]').click()
    await page.locator('[data-offers-choose-all]').click()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
  }
  await page.emulateMedia({ colorScheme: 'light' })
  // 1280 at 200 % is 640
  for (const width of [1440, 1280, 640]) {
    await page.setViewportSize({ width, height: 900 })
    // narrower the panel lies folded at the edge
    if (width === 640) await showTab(page, 'comments')
    await expect(cards(page).first()).toBeVisible()
    await expect.poll(() => sideways(page), `at ${width}`).toEqual([])
    expect(await cut(page), `at ${width}`).toEqual([])
  }
})

test('phones with a thumb, 390 and 320 pixels: every button is high enough, nothing moves sideways, and the panel stays open after a press', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  await openPage(page, team, made)
  await cardOf(page, made.findings[FAST]).locator('[data-offer-main]').click()
  await expect(cardOf(page, made.findings[FAST]).locator('[data-offer-accept]')).toBeVisible()
  for (const width of [390, 320]) {
    const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width, height: 844 }, hasTouch: true, isMobile: true, baseURL: test.info().project.use.baseURL })
    const phone = await context.newPage()
    await phone.goto(page.url())
    // the panel lies over the text there, and opens from the bar
    await phone.locator('.frame-bar [data-frame-open]').tap({ timeout: 30_000 })
    await openPanel(phone, 'comments')
    await expect(cards(phone)).toHaveCount(7)
    await cards(phone).locator('[data-offer-main]').first().tap()
    await expect(said(phone).locator('[data-offers-undo]')).toBeVisible()
    await expect(cards(phone).locator('[data-offer-accept]').first()).toBeVisible()
    expect(await sideways(phone), `at ${width}`).toEqual([])
    expect(await cut(phone), `at ${width}`).toEqual([])
    await phone.locator('[data-offers-choose]').tap()
    await phone.locator('[data-offers-choose-all]').tap()
    await expect(phone.locator('[data-offers-take]')).toBeInViewport()
    expect(await sideways(phone), `choosing at ${width}`).toEqual([])
    expect(await cut(phone), `choosing at ${width}`).toEqual([])
    await phone.locator('[data-offers-choose-stop]').tap()
    await said(phone).locator('[data-offers-undo]').tap()
    await expect(said(phone)).toContainText('The change was taken back.')
    await context.close()
  }
})

test('without the new screens nothing of it is there', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' }, [], { hasOffers: true })
  await setNewScreens(team, false)
  await openDocument(page, team, made.target, 'requirements')
  await openPanel(page, 'comments')
  await expect(page.locator('[data-comment-thread-item]')).toHaveCount(7)
  await page.locator(`[data-comment-thread-item="${made.findings[FAST]!.id}"]`).getByRole('button').click()
  await expect(threadView(page)).toBeVisible()
  await expect(page.locator('[data-offers-said], [data-thread-offer], [data-offer-main], [data-offers-choose], [data-offer-settled]')).toHaveCount(0)
})
