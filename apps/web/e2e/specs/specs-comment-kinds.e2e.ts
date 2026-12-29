/**
 * RVW-2 on the local stack: the kinds of the open findings in the text, in the bar above it and in the list of the Comments tab.
 *
 * - The seven findings of a page: the same numbers in text, bar and list; a press on "3 missing" shows only those, for this person alone,
 *   and goes to the first of them; Hide takes the marks away; a reload and a second tab with the address show the same.
 * - The place that a finding contradicts opens beside the text with the words of both, and Back closes it.
 * - Not a problem: with a reason, once although pressed twice while the answer takes 3 s; when it fails the mark and the reason stay; the
 *   others see the new numbers within 2 s.
 * - Who may not comment sees kinds and numbers and no buttons; a Commenter settles only what they wrote.
 * - Two kinds on one line, passages that overlap, a table, a heading, a block of code, a text that was deleted; nothing left after a review.
 * - A new comment starts without a kind; what is said already leads to the comment that says it.
 * - Writing at the start of a marked line; keyboard; phones; 200 % zoom; contrast, light and dark; without the new screens nothing changes.
 */
import type { Page, Route } from '@playwright/test'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { bar, cardKinds, cards, chipsInText, comment, findingsPage, type FindingsPage } from './support/findings.ts'
import { clientOf, expect, openSpec, setNewScreens, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, selectText, untilStored } from './support/spec-editor.ts'
import { expectPanelOpen, openPanel, showTab } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

/** Every chip of the page's text, as a screen reader says it, in the order of the text. */
const ALL = ['Contradicts, 1 of 2', 'Missing, 1 of 3', 'Unclear, 1 of 2', 'Unclear, 2 of 2', 'Missing, 2 of 3', 'Contradicts, 2 of 2', 'Missing, 3 of 3']
const MISSING = ALL.filter((chip) => chip.startsWith('Missing'))

const soon = (timeout = 15_000) => ({ timeout, intervals: [20, 50, 100] })
const kindButton = (page: Page, kind: string) => bar(page).locator(`[data-findings-kind="${kind}"]`)
const threadView = (page: Page) => page.locator('[data-comment-thread-view]')
const cardOf = (page: Page, finding: SpecCommentThread) => page.locator(`[data-finding-card="${finding.id}"]`)

async function openPage(page: Page, team: SpecsTeam, { target }: FindingsPage, query = ''): Promise<void> {
  await openDocument(page, team, target, 'requirements', query)
  await expect(bar(page)).toBeVisible()
}

/** The buttons that are smaller than 24 pixels or outside of the window. */
const tooSmall = (page: Page, buttons: string): Promise<string[]> =>
  page.locator(buttons).evaluateAll((all) =>
    all.map((button) => ({ words: button.textContent, box: button.getBoundingClientRect() })).filter(({ box }) => box.height < 24 || box.width < 24 || box.right > window.innerWidth || box.left < 0).map(({ words, box }) => `${words} ${Math.round(box.width)}x${Math.round(box.height)} at ${Math.round(box.left)}`),
  )

const stored = async (team: SpecsTeam, documentId: string) => (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items

test('seven findings: text, bar and list agree; one kind alone, and Hide, for this person only; a reload and a second tab show the same', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const other = team.owner.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' })
  await openPage(page, team, made)
  await openPage(other, team, made)
  await expect.poll(() => chipsInText(page), soon()).toEqual(ALL)
  await expect(bar(page)).toHaveText(/2 contradict\s*3 missing\s*2 unclear\s*Hide/)
  await openPanel(page, 'comments')
  await expect(page.locator('[data-findings-title]')).toHaveText('7 things stand in the way of building this.')
  await expect.poll(() => cardKinds(page)).toEqual(['contradicts', 'contradicts', 'missing', 'missing', 'missing', 'unclear', 'unclear'])
  await expect(cards(page).first()).toContainText(/1\.2 and Saved basket/)
  await page.locator('[data-findings-order]').selectOption('text')
  await expect.poll(() => cardKinds(page), 'where two are on one line, the one that begins first').toEqual(['contradicts', 'missing', 'unclear', 'unclear', 'missing', 'missing', 'contradicts'])

  // one press, from the top of the page with another tab open: the first passage of the kind is in view
  await openPanel(page, 'checks')
  await kindButton(page, 'missing').click()
  await expect(editorContent(page).locator('[data-finding-chip]').first()).toBeInViewport()
  await expect.poll(() => chipsInText(page)).toEqual(MISSING)
  await expect(kindButton(page, 'missing')).toHaveAttribute('aria-pressed', 'true')
  await expectPanelOpen(page, 'comments')
  await expect.poll(() => cardKinds(page)).toEqual(['missing', 'missing', 'missing'])
  await expect(page).toHaveURL(/\?order=text&findings=missing$/)
  expect(await chipsInText(other), 'the other person sees them all').toEqual(ALL)

  await page.reload()
  await expect.poll(() => chipsInText(page), soon(30_000)).toEqual(MISSING)
  const second = await page.context().newPage()
  await second.goto(page.url())
  await expect.poll(() => chipsInText(second), soon(30_000)).toEqual(MISSING)
  await expect(kindButton(second, 'missing')).toHaveAttribute('aria-pressed', 'true')
  await second.close()

  // pressed again: all of them
  await kindButton(page, 'missing').click()
  await expect.poll(() => chipsInText(page)).toEqual(ALL)
  // Hide takes the marks of normal comments away too, and nothing of the text
  await bar(page).getByRole('button', { name: 'Hide the marks in the text' }).click()
  await expect(editorContent(page).locator('[data-finding-chip], .spec-finding-block, .spec-finding-words, .spec-comment-range')).toHaveCount(0)
  await expect(page).toHaveURL(/marks=off/)
  await expect(bar(page)).toContainText('3 missing')
  expect(await chipsInText(other)).toEqual(ALL)
  await page.reload()
  await expect(bar(page).getByRole('button', { name: 'Show the marks in the text' })).toBeVisible({ timeout: 30_000 })
  await expect(editorContent(page)).toContainText('show the merged basket')
  await expect(editorContent(page).locator('[data-finding-chip]')).toHaveCount(0)
  await bar(page).getByRole('button', { name: 'Show the marks in the text' }).click()
  await expect.poll(() => chipsInText(page)).toEqual(ALL)
  await expect(page).not.toHaveURL(/marks/)
})

test('the contradicting place opens beside the text with the words of both; the filter is still there when it closes', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' })
  const code = await comment(team, made.documentId, { exact: 'put every item of both baskets', kind: 'differs', body: 'The code takes the newer basket.', other: { type: 'code', path: 'src/basket/merge.ts', line: 12, endLine: 20 } })
  await page.setViewportSize({ width: 1440, height: 900 })
  await openPage(page, team, made)
  await kindButton(page, 'contradicts').click()
  await expect(cards(page)).toHaveCount(2)
  await cards(page).first().getByRole('link', { name: 'Saved basket' }).click()
  const sheet = page.locator('[data-passage-sheet="document"]')
  await expect(sheet.locator('[data-passage-both]')).toContainText(/This page, 1\.2\s*add the numbers\s*Saved basket\s*keep the higher number/)
  const there = sheet.locator('[data-passage-there]')
  await expect(there).toHaveText('keep the higher number')
  await expect(there).toBeInViewport()
  await expect(editorContent(page).locator(`[data-comment-thread="${made.findings[0]!.id}"]`)).toBeInViewport()
  await expect(page).toHaveURL(/findings=contradicts&sheet=passage:/)
  await expectNoSeriousViolations(page)

  // the same address in another tab; back to the list with what was chosen there
  const second = await page.context().newPage()
  await second.goto(page.url())
  await expect(second.locator('[data-passage-there]')).toHaveText('keep the higher number', { timeout: 30_000 })
  await second.close()
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  await expect(kindButton(page, 'contradicts')).toHaveAttribute('aria-pressed', 'true')
  await expect(cards(page)).toHaveCount(2)

  // lines of code have no page here: their place in words
  await kindButton(page, 'differs').click()
  await cardOf(page, code).getByRole('link', { name: 'src/basket/merge.ts' }).click()
  await expect(page.locator('[data-passage-sheet="code"]')).toContainText('src/basket/merge.ts, lines 12 to 20')
  await page.keyboard.press('Escape')

  // words that were written anew since are not there any more: at the criterion then
  const saved = team.owner.page
  await openSpec(saved, team, made.target.project.key, 'saved-basket', 'requirements')
  await expect(saved.locator('[data-editor-ready="true"][data-editor-editable="true"]')).toBeVisible({ timeout: 30_000 })
  await selectText(saved, 'keep the higher number')
  await saved.keyboard.type('count it once')
  await untilStored(team, made.savedId, (markdown) => markdown.includes('SHALL count it once'), 'the other words')
  await kindButton(page, 'contradicts').click()
  await cards(page).first().getByRole('link', { name: 'Saved basket' }).click()
  await expect(there).toHaveText('WHEN an item is saved twice THE SYSTEM SHALL count it once')
})

test('Not a problem: a reason is needed; slow and pressed twice it is sent once; failed, the mark and the reason stay; the others see it within 2 s', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { page, consoleGuard } = team.people[EDITOR]!
  const other = team.owner.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' })
  const [clash] = made.findings
  await openPage(page, team, made)
  await openPage(other, team, made)
  await openPanel(page, 'comments')
  const card = cardOf(page, clash!)
  await card.getByRole('button', { name: 'Not a problem: Contradicts, 1 of 2' }).click()
  const form = card.locator('[data-finding-reason]')
  const reason = form.getByLabel('Why is it not a problem?')
  await expect(reason).toBeFocused()
  await reason.press('Enter')
  await expect(form.getByRole('alert')).toHaveText('Write a reason in one line.')
  // Escape closes it and the focus goes back to its button
  await reason.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(card.locator('[data-finding-dismiss]')).toBeFocused()
  await page.keyboard.press('Enter')

  let sent = 0
  let answer: (route: Route) => Promise<void> = (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"x"}}' })
  await page.route(/\/comment-threads\/[^/]+\/resolve$/, async (route) => {
    sent += 1
    await answer(route)
  })
  consoleGuard.allow('503')
  await reason.fill('The two baskets are counted in different ways on purpose')
  await reason.press('Enter')
  await expect(form.getByRole('alert')).toContainText('go through')
  await expect(reason).toHaveValue('The two baskets are counted in different ways on purpose')
  expect(await chipsInText(page)).toEqual(ALL)

  sent = 0
  answer = async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue()
  }
  await form.locator('[data-finding-reason-send]').click()
  await expect(form).toHaveAttribute('aria-busy', 'true')
  await expect(form.locator('[data-finding-reason-send]')).toHaveText('Resolving…')
  await form.locator('[data-finding-reason-send]').click({ force: true })
  await reason.press('Enter')
  expect(await chipsInText(page), 'the mark waits for the answer').toEqual(ALL)
  await expect(card).toHaveCount(0)
  expect(sent).toBe(1)
  const rest = ['Missing, 1 of 3', 'Unclear, 1 of 2', 'Unclear, 2 of 2', 'Missing, 2 of 3', 'Contradicts, 1 of 1', 'Missing, 3 of 3']
  await expect.poll(() => chipsInText(page)).toEqual(rest)
  await expect.poll(() => chipsInText(other), soon(2_000)).toEqual(rest)
  await expect(bar(other)).toContainText('1 contradicts')

  // in the list of the resolved ones, with who said so and why; opened again it is a finding as before
  await page.locator('[data-comments-filter="resolved"]').click()
  const item = page.locator(`[data-comment-thread-item="${clash!.id}"]`)
  await expect(item).toContainText(/Contradicts.*Not a problem/)
  await item.getByRole('button').click()
  await expect(threadView(page)).toContainText('Not a problem, says Eddie Editor')
  await expect(threadView(page).locator('[data-comment-id]').last()).toContainText('The two baskets are counted in different ways on purpose')
  const row = (await stored(team, made.documentId)).find((one) => one.id === clash!.id)!
  expect([row.status, row.notAProblem === row.comments[1]!.id, row.comments.length]).toEqual(['resolved', true, 2])
  await threadView(page).locator('[data-comment-reopen]').click()
  await expect.poll(() => chipsInText(page), soon()).toEqual(ALL)
})

test('a Viewer sees kinds and numbers and no buttons; a Commenter settles what they wrote and nothing else', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }, { email: COMMENTER, orgRole: 'editor' }])
  const made = await findingsPage(team, { [VIEWER]: 'viewer', [COMMENTER]: 'commenter' })
  const own = await comment(team, made.documentId, { exact: 'put every item of both baskets', kind: 'twice', body: 'The same stands in Saved basket.' }, COMMENTER)
  const viewer = team.people[VIEWER]!.page
  await openPage(viewer, team, made)
  await expect.poll(async () => (await chipsInText(viewer)).length, soon()).toBe(8)
  await kindButton(viewer, 'missing').click()
  await expect(cards(viewer)).toHaveCount(3)
  await expect(viewer.locator('[data-finding-actions]')).toHaveCount(0)
  await editorContent(viewer).locator('[data-finding-chip]').first().click()
  await expect(threadView(viewer)).toContainText('Nothing says what happens to an item that is no longer sold.')
  await expect(threadView(viewer).locator('[data-comment-kind], [data-finding-dismiss], [data-comment-send]')).toHaveCount(0)

  const commenter = team.people[COMMENTER]!.page
  await openPage(commenter, team, made)
  await openPanel(commenter, 'comments')
  await expect(cards(commenter)).toHaveCount(8)
  await expect(commenter.locator('[data-finding-reply]')).toHaveCount(8)
  await expect(commenter.locator('[data-finding-dismiss]')).toHaveCount(1)
  await cardOf(commenter, own).locator('[data-finding-dismiss]').click()
  await cardOf(commenter, own).getByLabel('Why is it not a problem?').fill('I read it wrong')
  await cardOf(commenter, own).locator('[data-finding-reason-send]').click()
  await expect(cardOf(commenter, own)).toHaveCount(0)
  await expect.poll(async () => (await chipsInText(viewer)).length, soon()).toBe(3)
})

test('two kinds on one line, overlapping passages, a heading, a table, a block of code; a text that is deleted; nothing left after a review', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  await setNewScreens(team, true)
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, '# Prices\n\n## Rounding\n\nA price has two digits after the point and is rounded up.\n\nThis line will go.\n\n| Name | Price |\n| --- | --- |\n| Tea | 4.505 |\n\n```json\n{\n  "price": 4.505,\n  "currency": "EUR"\n}\n```\n')
  const made: FindingsPage = { target, documentId, savedId: '', findings: [] }
  await comment(team, documentId, { exact: 'two digits after the point', kind: 'unclear', body: 'Also for yen?' })
  await comment(team, documentId, { exact: 'after the point and is rounded up', kind: 'contradicts', body: 'The table has three digits.' })
  await comment(team, documentId, { exact: 'Rounding', kind: 'missing', body: 'Nothing about totals.' })
  await comment(team, documentId, { exact: '"currency": "EUR"', kind: 'differs', body: 'The code sends the currency first.' })
  await comment(team, documentId, { exact: 'Tea', kind: 'twice', body: 'Tea stands in the list of goods too.' })
  const gone = await comment(team, documentId, { exact: 'This line will go.', kind: 'contradicts', body: 'It stays, says the plan.' })
  await openPage(page, team, made)
  const text = editorContent(page)
  await expect.poll(() => chipsInText(page), soon()).toEqual(['Missing, 1 of 1', 'Contradicts, 1 of 2', 'Unclear, 1 of 1', 'Contradicts, 2 of 2', 'Written twice, 1 of 1', 'Differs, 1 of 1'])
  // the line with two kinds has the colour of the worse one, both chips beside each other, and both passages are marked
  const line = text.locator('p', { hasText: 'A price has two digits' })
  await expect(line).toHaveAttribute('data-finding-worst', 'contradicts')
  await expect(line.locator('[data-finding-chip]')).toHaveCount(2)
  await expect(text.locator('h2.spec-finding-block')).toHaveAttribute('data-finding-worst', 'missing')
  await expect(text.locator('td .spec-finding-block, td.spec-finding-block')).toHaveCount(1)
  // in code only the line is marked
  await expect.poll(async () => (await text.locator('pre .spec-finding-lines').allTextContents()).join('')).toBe('  "currency": "EUR"')

  // the whole line is deleted: the finding is at the end of the list, and still opens
  await selectText(page, 'This line will go.')
  await page.keyboard.press('Delete')
  await openPanel(page, 'comments')
  await expect(page.locator('[data-findings-gone]')).toHaveText('The text is gone', { timeout: 30_000 })
  await expect(cards(page).last()).toHaveAttribute('data-finding-card', gone.id)
  await expect(bar(page)).toContainText('2 contradict')
  await cardOf(page, gone).locator('[data-finding-open]').click()
  await expect(threadView(page).locator('[data-comment-orphaned-note]')).toBeVisible()
  await threadView(page).locator('[data-comment-close]').click()

  // all are resolved: no bar; after a review the list says so with its day
  const { items } = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: {} })
  for (const one of items) await clientOf(team).call('specs.comments.resolve', { params: { orgId: team.orgId, threadId: one.id } })
  await expect(bar(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('[data-findings], [data-findings-none]')).toHaveCount(0)
  await page.route(/\/comment-threads\?/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), reviewedAt: '2026-12-27T10:00:00.000Z' } })
  })
  await page.reload()
  await openPanel(page, 'comments')
  await expect(page.locator('[data-findings-none]')).toHaveText(/Nothing that stands in the way of building\.\s*Reviewed on .*2026/, { timeout: 30_000 })
  // The list is read again and again: one of these requests may be under way when the test ends
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('a new comment starts without a kind; the same said twice leads to the first; the kind of an open thread can be changed', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { page, consoleGuard } = team.people[EDITOR]!
  const made = await findingsPage(team, { [EDITOR]: 'editor' })
  await openPage(page, team, made)
  await selectText(page, 'put every item of both baskets')
  await page.keyboard.press('Control+Alt+KeyM')
  const form = page.locator('[data-new-comment]')
  const kind = form.getByLabel('Kind')
  await expect(kind).toHaveValue('')
  await kind.selectOption({ label: 'Unclear' })
  await form.locator('[data-comment-input]').fill('Also those that were deleted?')
  await form.locator('[data-comment-send]').click()
  await expect(form).toHaveCount(0)
  await expect(threadView(page)).toContainText('Unclear')
  await expect(bar(page)).toContainText('3 unclear')
  const first = (await stored(team, made.documentId)).find((one) => one.comments[0]!.body.startsWith('Also those'))!
  expect(first.kind).toBe('unclear')

  consoleGuard.allow('409')
  await selectText(page, 'put every item of both baskets')
  await page.keyboard.press('Control+Alt+KeyM')
  await expect(kind, 'the next one starts without').toHaveValue('')
  await form.locator('[data-comment-input]').fill('What of deleted ones?')
  await kind.selectOption('unclear')
  await form.locator('[data-comment-send]').click()
  await expect(form.locator('[data-comment-error]')).toContainText('An open comment of this kind is on these words already.')
  await form.getByRole('button', { name: 'Open it' }).click()
  await expect(threadView(page)).toHaveAttribute('data-comment-thread-view', first.id)

  // another kind, and none: a normal comment again
  await threadView(page).getByLabel('Kind').selectOption('missing')
  await expect(bar(page)).toContainText('4 missing')
  await threadView(page).getByLabel('Kind').selectOption('')
  await expect(bar(page)).toContainText('3 missing')
  await expect(editorContent(page).locator(`.spec-comment-range[data-comment-thread="${first.id}"]`)).toHaveCount(1)
  await expect(page.locator(`[data-comment-thread-item="${first.id}"]`)).toBeVisible()
})

test('Reply on a card, a chip by keyboard, and writing at the start and the end of a marked line', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' })
  await openPage(page, team, made)
  await openPanel(page, 'comments')
  await cardOf(page, made.findings[1]!).getByRole('button', { name: 'Reply: Missing, 1 of 3' }).click()
  await expect(threadView(page).getByLabel('Reply to this thread')).toBeFocused()
  await expect(cardOf(page, made.findings[1]!)).toHaveAttribute('aria-current', 'true')

  const chip = editorContent(page).locator(`[data-finding-chip="${made.findings[2]!.id}"]`)
  await chip.focus()
  await page.keyboard.press('Enter')
  await expect(threadView(page)).toHaveAttribute('data-comment-thread-view', made.findings[2]!.id)
  await expect(chip).toHaveAttribute('aria-pressed', 'true')

  await caretAtEndOf(page, 'show the merged basket')
  await page.keyboard.type(' at once')
  await page.keyboard.press('Home')
  await page.keyboard.type('Then ')
  await untilStored(team, made.documentId, (markdown) => markdown.includes('3. Then THE SYSTEM SHALL show the merged basket at once'), 'what was typed on both sides of the finding')
  await expect.poll(async () => (await chipsInText(page)).length).toBe(7)
  // a copied line does not hold the chip
  await selectText(page, 'show the merged basket')
  expect(await page.evaluate(() => window.getSelection()!.toString())).not.toContain('Missing')
})

test('phones, 200 % zoom, light and dark, a contrast theme', async ({ browser, browserName, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' })
  await openPage(page, team, made)
  await openPanel(page, 'comments')
  await expect(cards(page)).toHaveCount(7)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.emulateMedia({ colorScheme: 'light', forcedColors: 'active' })
  const edge = await editorContent(page).locator('[data-finding-chip]').first().evaluate((chip) => getComputedStyle(chip).borderTopColor)
  // Safari has no contrast theme: its engine answers the question of the style sheet in a test, and changes no colour
  if (browserName !== 'webkit') expect(edge).not.toMatch(/^rgba\(.*, 0\)$|transparent/)
  await page.emulateMedia({ forcedColors: 'none' })

  // 1280 at 200 % is 640; then the phones. The list lies folded there (PGE-1), and opens over the text
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(bar(page)).toBeInViewport()
    await expect(cards(page).first()).toBeHidden()
    const inText = await tooSmall(page, '[data-findings-bar] button, [data-finding-chip]')
    await showTab(page, 'comments')
    await expect(cards(page).first()).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `nothing moves sideways at ${width}`).toBeLessThanOrEqual(0)
    expect([...inText, ...(await tooSmall(page, '[data-finding-card] [data-finding-actions] button'))], `at ${width}`).toEqual([])
    await page.locator('[data-frame-close-panel]').click()
  }
  // a press on a number shows the text and not the list
  await kindButton(page, 'unclear').click()
  await expect(editorContent(page).locator('[data-finding-chip]').first()).toBeInViewport()
  await expect.poll(() => chipsInText(page)).toEqual(['Unclear, 1 of 2', 'Unclear, 2 of 2'])
  await kindButton(page, 'unclear').click()

  await showTab(page, 'comments')
  // the other place covers the page there, and its arrow leads back
  await page.locator('[data-finding-other="document"] a').first().click()
  await expect(page.locator('[data-passage-there]')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
})

test('without the new screens a comment with a kind looks as every comment did', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const made = await findingsPage(team, { [EDITOR]: 'editor' })
  await setNewScreens(team, false)
  await openDocument(page, team, made.target, 'requirements', '?findings=missing&marks=off')
  await expect(editorContent(page).locator('.spec-comment-marker')).toHaveCount(7, { timeout: 30_000 })
  await openPanel(page, 'comments')
  await expect(page.locator('[data-comment-thread-item]')).toHaveCount(7)
  await expect(page.locator('[data-findings-bar], [data-findings], [data-finding-chip], [data-kind]')).toHaveCount(0)
})
