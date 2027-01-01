/**
 * PGE-2 (#1878): one bar for a document. `specs-document-frame.e2e.ts` tests the three parts around it.
 *
 * - The bar says the name, the state and one fact, and has Connections, Share and three dots. Under it stands one line of 24 pixels with the
 *   documents of the spec: the open one is strong, pressing another one opens it.
 * - What people do most is done from the menu alone: ask for approval, approve, take it back, name a version, compare, history, outline,
 *   Word, copy link, move, rename, suggesting and back.
 * - Selected text has one small bar: comment, ask the agent, bold, link, make a work item. Alt+F10 leads to it, Escape back.
 * - "/" in the text opens the list of what can be added.
 * - A Viewer and a guest find nothing that would fail; an Admin has Delete. What is not possible now is grey and says why.
 * - Two people are asked for their approval: each has a card, and it goes when they are done.
 * - An action that the server refuses says so at the bar, and the text stays. An answer of three seconds shows that it waits, and pressing
 *   twice does it once.
 * - Shift+F10 on the name opens the menu. On a phone it fits, with every entry 44 pixels high, and the phases stand below the text.
 * - axe finds nothing serious with the menu, the bar at the text and the list open, light and dark.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { allowClipboard, pasteElsewhere } from '../support/clipboard.ts'
import { signInNew } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { chooseMode, documentActions, runDocumentAction, runSelectionAction, selectionActions } from './support/document-actions.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { commentsBeside, showTab } from './support/side-panel.ts'
import { caretAtEndOf, documentText, editorContent, lockDocument, seedDocument, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'

const EDDIE = 'editor@acme.test'
const ADAM = 'admin@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: ADAM, orgRole: 'admin' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

const TEXT = '# Requirements Document\n\n## Introduction\n\nThe shop keeps the basket of a customer for ninety days.\n\n## Requirements\n\n### Requirement 1: The basket stays\n\n**User Story:** As a customer, I want my basket back, so that I need not fill it again.\n\n#### Acceptance Criteria\n\n1. WHEN a customer signs in THE SYSTEM SHALL show the basket of the last visit\n'
const SENTENCE = 'The shop keeps the basket of a customer for ninety days.'

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const bar = (page: Page) => page.locator('.frame-page-bar')
const dots = (page: Page) => page.locator('[data-page-bar-menu]')
const menu = (page: Page) => page.locator('[data-page-bar-entries]')
const entry = (page: Page, marker: string) => menu(page).locator(marker)
const search = (page: Page) => menu(page).locator('[data-page-bar-search]')
const phases = (page: Page) => page.locator('[data-phase-line] li')
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const card = (page: Page, id: string) => page.locator(`[data-document-alert="${id}"]`)
const atText = (page: Page) => page.locator('[data-selection-menu]')
const slash = (page: Page) => page.locator('[data-slash-menu]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** Opens the menu and presses an entry of it. */
async function press(page: Page, marker: string): Promise<void> {
  await dots(page).click()
  await entry(page, marker).click()
}

async function shop(team: SpecsTeam, text = TEXT) {
  const project = await createProject(team, { name: 'Storefront checkout', key: 'BAR' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VICTOR, 'viewer')
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  const documents = Object.fromEntries(spec.documents.map((d) => [d.kind, d.id]))
  await seedDocument(team, documents.requirements!, text)
  return { project, spec, documents, requirements: documents.requirements!, url: (document = 'requirements', query = '') => `${specsPaths.spec(team.orgSlug, 'BAR', spec.slug, document)}${query}` }
}

test.afterEach(closeGuests)

test('the bar says what is open, and the line of the phases leads from one document to the next', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, TEAM)
  const { url, spec } = await shop(team)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, url(), ready(page))

  await expect(bar(page).locator('[data-bar-part="title"]')).toHaveText('Saved basket')
  await expect(bar(page).locator('[data-bar-part="state"]')).toHaveText(en('specs.frame.state.draft'))
  await expect(bar(page).locator('[data-bar-part="fact"]')).toContainText('Requirements')
  await expect(bar(page).locator('[data-bar-action]')).toHaveCount(2)
  await expect(bar(page).locator('[data-connections-button]')).toBeVisible()
  await expect(bar(page).locator('[data-document-action="shares.share"]')).toBeVisible()

  // Each phase has a full-height target and the current phase has a visible background.
  await expect(phases(page)).toHaveText(['Requirements', 'Design', 'Tasks'])
  await expect(page.locator('[data-phase-line] [aria-current="page"]')).toHaveText('Requirements')
  expect(await page.locator('[data-phase-line] [aria-current="page"]').evaluate((word) => word.getBoundingClientRect().height)).toBeGreaterThanOrEqual(36)
  await expect(page.locator('[data-phase-line] [aria-current="page"]')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await phases(page).nth(1).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`/s/${spec.slug}/design$`))
  await expect(page.locator('[data-phase-line] [aria-current="page"]')).toHaveText('Design')
  // with the keyboard the place in the line is kept
  await phases(page).nth(2).getByRole('link').press('Enter')
  await expect(page.locator('[data-phase-line] [aria-current="page"]')).toHaveText('Tasks')
  await expect(page.locator('[data-phase-line] [aria-current="page"]')).toBeFocused()
  await expect(ready(page)).toBeVisible()

  // Build is an entry of the menu, and stands in the line while it is open; the way back is the line
  await press(page, '[data-plan-tab-link]')
  await expect(page).toHaveURL(/\/plan$/)
  await expect(phases(page)).toHaveText(['Requirements', 'Design', 'Tasks', en('specs.approvals.build.name')])
  await expect(page.locator('[data-phase-line] [aria-current="page"]')).toHaveText(en('specs.approvals.build.name'))
  await dots(page).click()
  await expect(menu(page)).toBeVisible()
  await expect(entry(page, '[data-plan-tab-link]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await phases(page).first().getByRole('link').click()
  await expect(editorContent(page)).toContainText(SENTENCE)

  // the button that folds a part away comes with the mouse and with the keyboard
  const fold = page.locator('[data-frame-close-tree]')
  await page.mouse.move(700, 600)
  await expect(fold).toHaveCSS('opacity', '0')
  await page.locator('.document-tree').hover()
  await expect(fold).toHaveCSS('opacity', '1')
  await page.mouse.move(700, 600)
  await expect(fold).toHaveCSS('opacity', '0')
  await fold.focus()
  await expect(fold).toHaveCSS('opacity', '1')
})

test('from the menu alone: a version, compare, history, outline, Word, the link, another name, another folder, suggesting', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { url, project, spec, requirements } = await shop(team)
  await clientOf(team).call('specs.contents.addFolder', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Checkout', parentId: null } })
  await allowClipboard(page)
  await openShown(page, team, url(), ready(page))

  // more than twelve entries: what is typed goes into its search, and Enter takes the first one that is left
  await dots(page).click()
  await expect(menu(page).getByRole('group').first()).toHaveAccessibleName(en('specs.frame.menu.work'))
  await expect(menu(page).getByRole('group').last()).toHaveAccessibleName(en('specs.frame.menu.danger'))
  await expectNoSeriousViolations(page)
  await page.keyboard.type('zebra')
  await expect(search(page)).toHaveValue('zebra')
  await expect(menu(page)).toContainText(en('specs.pageBar.searchNone', { words: 'zebra' }))
  // who does not know the name finds it by other words, below what has them in its name
  await search(page).fill('undo')
  await expect(menu(page).getByRole('group').last()).toHaveAccessibleName(en('specs.pageBar.searchMeant'))
  await expect(entry(page, '[data-bar-entry="history"]')).toBeVisible()
  await search(page).fill('email')
  await expect(entry(page, '[data-document-action="doc-files.download"]')).toBeVisible()
  await search(page).fill('name this')
  await page.keyboard.press('Enter')
  await page.locator('[data-version-name-input]').fill('Read by the shop')
  await page.locator('[data-version-name-input]').press('Enter')
  await expect(bar(page).locator('[data-action-said]')).toContainText('Read by the shop')
  await expect(dots(page)).toBeFocused()

  // nothing changed since: it is said, and with a change the comparison opens
  await caretAtEndOf(page, SENTENCE)
  await page.keyboard.type(' Then it is empty.')
  await untilStored(team, requirements, (text) => text.includes('Then it is empty.'), 'the new sentence')
  await press(page, '[data-bar-entry="compare"]')
  await expect(page.locator('[data-compare-title]')).toBeVisible()
  await page.keyboard.press('Escape')
  await openShown(page, team, url(), ready(page))

  await press(page, '[data-bar-entry="history"]')
  await expect(page.locator('[data-history-panel]')).toBeVisible()
  await expect(page.locator('[data-history-panel] [data-history-name]')).toHaveText(['Read by the shop'])
  await press(page, '[data-bar-entry="outline"]')
  await expect(page.locator('[data-outline-entry]').first()).toBeVisible()

  // Word
  await press(page, '[data-document-action="doc-files.download"]')
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-document-file-start]').click()])
  expect(file.suggestedFilename()).toBe('saved-basket-requirements.docx')
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'document-file')).toHaveCount(0)

  // the address, without what only this visit asked for
  await press(page, '[data-copy-link]')
  await expect(bar(page).locator('[data-action-said]')).toHaveText(en('specs.pageBar.settings.copied'))
  expect(await pasteElsewhere(page)).toMatch(new RegExp(`${url()}$`))
  await bar(page).locator('[data-action-said] button').click()
  await expect(bar(page).locator('[data-action-said]')).toHaveCount(0)

  // another folder, and the menu says which one it is
  await press(page, '[data-part-move]')
  await dialog(page, 'move-parts').getByRole('radio', { name: 'Checkout' }).check()
  await dialog(page, 'move-parts').locator('[data-move-save]').click()
  await expect(dialog(page, 'move-parts')).toHaveCount(0)
  await dots(page).click()
  await expect(entry(page, '[data-part-place]')).toHaveText(en('specs.frame.menu.belongsTo', { folder: 'Checkout' }))
  await page.keyboard.press('Escape')
  await expect(dots(page)).toBeFocused()

  // another name, in the bar at once
  await press(page, '[data-item-rename="spec"]')
  await dialog(page, 'rename-item').getByLabel(en('specs.productDocs.new.title'), { exact: true }).fill('Basket that stays')
  await dialog(page, 'rename-item').locator('[data-item-rename-save]').click()
  await expect(bar(page).locator('[data-bar-part="title"]')).toHaveText('Basket that stays')

  // suggesting: the line says it, and what is typed is a suggestion
  await chooseMode(page, 'suggesting')
  await expect(page.locator('[data-frame-mode="suggesting"]')).toHaveText(en('specs.editor.mode.suggesting'))
  await dots(page).click()
  await expect(entry(page, '[data-mode="suggesting"]')).toHaveAttribute('aria-checked', 'true')
  await expect(entry(page, '[data-mode="editing"]')).toHaveAttribute('aria-checked', 'false')
  await expect(entry(page, '[data-mode="suggesting"]')).toContainText('Alt')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+Alt+E')
  await expect(page.locator('[data-frame-mode]')).toHaveCount(0)

  // every one of them is in the menu, and none is there twice
  const ids = await documentActions(page)
  expect(ids).toEqual([...new Set(ids)])
  expect(await storedMarkdown(team, requirements)).toContain('Then it is empty.')
  expect((await clientOf(team).call('specs.specs.get', { params: { orgId: team.orgId, specId: spec.id } })).title).toBe('Basket that stays')
})

test('an approval: two people are asked and each has a card; approve, take it back, and what is approved is grey and says why', async ({ page, browser, specsTeam }) => {
  test.setTimeout(200_000)
  const team = await specsTeam(browser, TEAM)
  const { url } = await shop(team)
  const eddie = team.people[EDDIE]!
  const adam = team.people[ADAM]!
  await openShown(eddie.page, team, url(), ready(eddie.page))

  // two have to approve; Eddie asks both, from the menu
  await openShown(page, team, url(), ready(page))
  await press(page, '[data-approval-policy-open]')
  await dialog(page, 'approval-policy').locator('[data-policy-required]').fill('2')
  await dialog(page, 'approval-policy').locator('[data-approval-policy-save]').click()
  await expect(dialog(page, 'approval-policy')).toHaveCount(0)
  await press(eddie.page, '[data-step-action="requestReview"][data-step-phase="requirements"]')
  for (const id of [team.owner.userId, userIdOf(team, ADAM)]) await dialog(eddie.page, 'request-review').locator(`[data-review-person="${id}"]`).check()
  await dialog(eddie.page, 'request-review').locator('[data-request-review-confirm]').click()
  await expect(dialog(eddie.page, 'request-review')).toHaveCount(0)
  await expect(bar(eddie.page).locator('[data-bar-part="state"]')).toHaveText(en('specs.frame.state.inReview'))
  // he is asked for nothing
  await expect(card(eddie.page, 'approve-requirements')).toHaveCount(0)

  // both have the card, over every tab of the panel
  for (const who of [page, adam.page]) {
    await openShown(who, team, url(), ready(who))
    await expect(card(who, 'approve-requirements')).toBeVisible()
    await showTab(who, 'connections')
    await expect(card(who, 'approve-requirements')).toBeVisible()
  }
  await expectNoSeriousViolations(page)

  // Adam approves with the card's button, takes it back from the menu, and is asked again
  const approve = async (who: Page) => {
    await card(who, 'approve-requirements').getByRole('button').first().click()
    await dialog(who, 'approve-phase').locator('[data-approve-confirm]').click()
    await expect(dialog(who, 'approve-phase')).toHaveCount(0)
    await expect(card(who, 'approve-requirements')).toHaveCount(0)
  }
  await approve(adam.page)
  await expect(card(page, 'approve-requirements')).toBeVisible()
  await press(adam.page, '[data-step-action="withdraw"]')
  await dialog(adam.page, 'withdraw-approval').locator('[data-phase-confirm]').click()
  await expect(dialog(adam.page, 'withdraw-approval')).toHaveCount(0)
  await expect(card(adam.page, 'approve-requirements')).toBeVisible()

  // both approve: it is agreed on for everybody, and the text of Eddie is closed
  await approve(adam.page)
  await page.evaluate(() => {
    const told: number[] = ((window as unknown as { __told: number[] }).__told = [])
    new MutationObserver(() => void (document.querySelector('[data-document-alert="locked"]') && told.push(performance.now()))).observe(document.body, { childList: true, subtree: true })
  })
  await approve(page)
  for (const who of [page, adam.page, eddie.page]) await expect(bar(who).locator('[data-bar-part="state"]')).toHaveText(en('specs.frame.state.approved'), { timeout: 15_000 })
  await expect(page.locator('[data-phase="requirements"]')).toHaveAttribute('data-done', '')
  await expect(card(eddie.page, 'locked')).toBeVisible({ timeout: 15_000 })
  // no card tells Olivia and Adam what they did themselves, also not for a moment, and not after a reload
  expect(await page.evaluate(() => (window as unknown as { __told: number[] }).__told)).toEqual([])
  await reloadShown(adam.page, team, ready(adam.page))
  await expect(bar(adam.page).locator('[data-bar-part="state"]')).toHaveText(en('specs.frame.state.approved'))
  await expect(card(adam.page, 'locked')).toHaveCount(0)

  // nothing can be added now: the entries are there, grey, with the reason
  await dots(eddie.page).click()
  const editing = entry(eddie.page, '[data-mode="editing"]')
  await expect(editing).toHaveAttribute('aria-disabled', 'true')
  await expect(editing.locator('small')).not.toBeEmpty()
  await editing.click({ force: true })
  await expect(menu(eddie.page)).toBeVisible()
  await eddie.page.keyboard.press('Escape')
  // a card that was understood does not come back with a reload
  await card(eddie.page, 'locked').getByRole('button', { name: en('specs.frame.alert.understood') }).click()
  await expect(card(eddie.page, 'locked')).toHaveCount(0)
  await reloadShown(eddie.page, team, ready(eddie.page))
  await expect(bar(eddie.page).locator('[data-bar-part="state"]')).toHaveText(en('specs.frame.state.approved'))
  await expect(card(eddie.page, 'locked')).toHaveCount(0)

  // Olivia opens it again: a draft for everybody, and Eddie writes
  await press(page, '[data-step-action="reopen"][data-step-phase="requirements"]')
  await dialog(page, 'reopen-phase').locator('[data-reopen-reason]').fill('The number of days is not agreed on.')
  await dialog(page, 'reopen-phase').locator('[data-reopen-confirm]').click()
  await expect(dialog(page, 'reopen-phase')).toHaveCount(0)
  await expect(page.locator('[data-phase="requirements"]')).not.toHaveAttribute('data-done', '')
  await expect(eddie.page.locator('[data-editor-editable="true"]')).toBeVisible({ timeout: 15_000 })
})

test('selected text has one small bar: bold, a link, a comment, the agent, a work item, all of it with the keyboard too', async ({ page, browser, specsTeam }) => {
  test.setTimeout(200_000)
  const team = await specsTeam(browser, TEAM)
  const { url, project, spec, requirements } = await shop(team)
  await openShown(page, team, url(), ready(page))
  await expect(atText(page)).toHaveCount(0)

  await selectText(page, 'ninety days')
  await expect(atText(page)).toBeVisible()
  await expect(atText(page).locator('[data-selection-button]').first()).toHaveText(en('specs.comments.new.action'))
  expect(await selectionActions(page)).toEqual(expect.arrayContaining(['comments.new', 'agent.ask', 'items.from-text']))
  await expectNoSeriousViolations(page)

  // Alt+F10, the arrows, and Escape: the text has the focus again, with the same words selected
  await selectText(page, 'ninety days')
  await page.keyboard.press('Alt+F10')
  await expect(atText(page).locator('[data-selection-button]').first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(atText(page).locator('[data-selection-button]').last()).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(atText(page).locator('[data-selection-button]').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editorContent(page)).toBeFocused()
  expect(await page.evaluate(() => String(window.getSelection()))).toBe('ninety days')

  // bold, on and off
  const bold = atText(page).locator('[data-selection-mark="bold"]')
  await bold.click()
  await expect(bold).toHaveAttribute('aria-pressed', 'true')
  await untilStored(team, requirements, (text) => text.includes('**ninety days**'), 'bold words')
  await bold.click()
  await untilStored(team, requirements, (text) => !text.includes('**ninety days**'), 'plain words')

  // a link: an address that does nothing good is refused, one without https:// gets it, and it can be taken away
  const link = atText(page).locator('[data-selection-mark="link"]')
  const address = atText(page).locator('[data-selection-link]')
  await link.click()
  await expect(address).toBeFocused()
  await address.fill('javascript:alert(1)')
  await address.press('Enter')
  await expect(atText(page).getByRole('alert')).toHaveText(en('specs.frame.selection.refused'))
  await address.fill('example.com/basket')
  await address.press('Enter')
  await untilStored(team, requirements, (text) => text.includes('[ninety days](https://example.com/basket)'), 'the link')
  await selectText(page, 'ninety days')
  await expect(link).toHaveAttribute('aria-pressed', 'true')
  await link.click()
  await expect(address).toHaveValue('https://example.com/basket')
  await atText(page).locator('[data-selection-unlink]').click()
  await untilStored(team, requirements, (text) => !text.includes('example.com'), 'no link')
  // Escape in the field leaves the text as it was
  await selectText(page, 'ninety days')
  await link.click()
  await address.fill('https://example.com')
  await address.press('Escape')
  await expect(address).toHaveCount(0)
  await expect(editorContent(page)).toBeFocused()

  // a work item: the words are its title and purpose, the spec is chosen. Who thinks better of it is in the text again
  await selectText(page, SENTENCE)
  await runSelectionAction(page, 'items.from-text')
  await expect(page.locator('[data-new-item-title]')).toHaveValue(SENTENCE)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-new-item-title]')).toHaveCount(0)
  await expect(editorContent(page)).toBeFocused()
  await expect.poll(() => page.evaluate(() => String(window.getSelection()))).toBe(SENTENCE)
  await runSelectionAction(page, 'items.from-text')
  await expect(page.locator('[data-new-item-title]')).toHaveValue(SENTENCE)
  await expect(page.locator('[data-new-item-feature]')).toHaveValue(spec.id)
  await page.locator('[data-new-item-title]').fill('Keep the basket')
  await page.locator('[data-new-item-create]').click()
  await expect(page.locator('[data-new-item-title]')).toHaveCount(0)
  // the item opens beside the text, and closed again the person goes on in the text
  const sheet = page.locator('[data-side-sheet^="item:"]')
  await expect(sheet.locator('[data-item-title]')).toHaveText('Keep the basket')
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(editorContent(page)).toBeFocused()
  const items = await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
  expect(items.items.map((item) => [item.title, item.specId])).toEqual([['Keep the basket', spec.id]])

  // a comment on it
  await selectText(page, 'ninety days')
  await runSelectionAction(page, 'comments.new')
  await page.keyboard.type('Why ninety?')
  await page.locator('[data-comment-send]').click()
  await expect.poll(async () => (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: requirements }, query: { status: 'all' } })).items.map((thread) => thread.comments[0]?.body)).toEqual(['Why ninety?'])

  // the agent is asked about the words beside the text; without a key it says there what it needs
  // (also in a low window, where the chats above it, which arrive later, push it below the edge)
  const high = page.viewportSize()!
  await page.setViewportSize({ width: high.width, height: 500 })
  await selectText(page, 'ninety days')
  await runSelectionAction(page, 'agent.ask')
  await expect(page.locator('[data-agent-setup]')).toHaveCount(1)
  await expect(page.locator('[data-agent-setup]')).toBeInViewport({ ratio: 1 })
  await page.setViewportSize(high)

  // a suggestion holds no looks: neither bold nor a link
  await chooseMode(page, 'suggesting')
  await selectText(page, 'ninety days')
  await expect(atText(page)).toBeVisible()
  await expect(atText(page).locator('[data-selection-mark]')).toHaveCount(0)
  expect(await storedMarkdown(team, requirements)).toContain(SENTENCE)
})

test('the bar at selected text leaves the buttons of a change free: above the words, or below the card where there is no room above', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, TEAM)
  const { url, requirements } = await shop(team, `${TEXT}\n${Array.from({ length: 40 }, (_, n) => `Line ${n + 1} of the notes.\n`).join('\n')}`)
  await clientOf(team).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: requirements }, body: { kind: 'replace', anchor: { quote: { exact: 'ninety days' } }, text: 'thirty days' } })
  await page.setViewportSize({ width: 1280, height: 720 })
  await openShown(page, team, url(), ready(page))
  const change = page.locator('[data-change-card]')
  await expect(change).toBeVisible({ timeout: 20_000 })
  const line = editorContent(page).locator('p', { hasText: 'The shop keeps' })
  /** Where the bar is: above the line of the words, below the card of the change, or on it. */
  const where = async () => {
    const [own, card, words] = await Promise.all([atText(page).boundingBox(), change.boundingBox(), line.boundingBox()])
    if (!own || !card || !words) return 'gone'
    return own.y + own.height <= words.y + 6 ? 'above' : own.y >= card.y + card.height ? 'below' : 'on it'
  }
  await selectText(page, 'The shop keeps')
  await expect(atText(page)).toBeVisible()
  await expect.poll(where).toBe('above')
  await expectNoSeriousViolations(page)

  // the line is the first one that is seen
  await page.keyboard.press('ArrowRight')
  await expect(atText(page)).toHaveCount(0)
  const atTop = () => line.evaluate((element) => element.closest('[data-frame-scroll]')!.scrollBy(0, element.getBoundingClientRect().top - element.closest('[data-frame-scroll]')!.getBoundingClientRect().top - 4))
  await atTop()
  await selectText(page, 'the basket of')
  await expect(atText(page)).toBeVisible()
  await expect.poll(where).toBe('below')
  // the card goes while the words stay selected: the bar is back at them
  await change.locator('[data-change-decision="accept"]').click()
  await expect(change).toHaveCount(0)
  await expect(line).toContainText('for thirty days.')
})

test('the bar never lies on the change that has to be decided: not on its first line, and not after the one before it was decided', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, TEAM)
  const LONG = 'The basket of a customer is kept for ninety days, on every device that they sign in with, also when they were away for a long time and come back.'
  const NEXT = 'Every shop keeps the basket of each customer, also of one who has not signed in yet, for'
  const { url, requirements } = await shop(team, TEXT.replace('## Introduction\n', `## Introduction\n\n${LONG}\n`))
  for (const [exact, text] of [['come back', 'return'], ['The shop keeps the basket of a customer for', NEXT]] as const) await clientOf(team).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: requirements }, body: { kind: 'replace', anchor: { quote: { exact } }, text } })
  await page.setViewportSize({ width: 1280, height: 800 })
  await openShown(page, team, url(), ready(page))
  const change = page.locator('[data-change-card]')
  const framed = editorContent(page).locator('.spec-change-framed')
  await expect(framed).toContainText('The basket of a customer is kept', { timeout: 20_000 })
  await expect.poll(async () => (await framed.boundingBox())!.height, 'the change is in the last of several lines').toBeGreaterThan(50)
  /** Whether the bar is off the paragraph and off the card. */
  const isFree = async () => {
    const [own, card, words] = await Promise.all([atText(page).boundingBox(), change.boundingBox(), framed.boundingBox()])
    return !!own && !!card && !!words && (own.y + own.height <= words.y + 1 || own.y >= card.y + card.height)
  }
  await selectText(page, 'return')
  await expect(atText(page)).toBeVisible()
  await expect.poll(isFree).toBe(true)

  // the next change stands lower or higher than the words that are still selected: what stood above it is shorter now
  await change.locator('[data-change-decision="accept"]').click()
  await expect(framed).toContainText(NEXT)
  await expect.poll(async () => (await framed.boundingBox())!.height, 'the next change has several lines too, so the bar can lie on its words without a touch of its card').toBeGreaterThan(50)
  await expect(atText(page)).toBeVisible()
  await expect.poll(isFree).toBe(true)
  await holds(isFree, true, 500, 'the bar beside the next change')
})

test('a change that is opened covers nothing: the bar at selected text comes when the person selects words, or with Alt+F10', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, TEAM)
  const { url, requirements } = await shop(team)
  const params = { orgId: team.orgId, documentId: requirements }
  await clientOf(team).call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact: 'ninety days' } }, text: 'thirty days' } })
  const { items } = await clientOf(team).call('specs.suggestions.list', { params, query: { status: 'pending' } })
  const change = page.locator('[data-change-card]')
  const selected = () => page.evaluate(() => getSelection()?.toString() ?? '')
  for (const [viewport, exact] of [[{ width: 1280, height: 800 }, 'signs in'], [{ width: 390, height: 780 }, 'fill it']] as const) {
    await page.setViewportSize(viewport)
    await openShown(page, team, `${url()}?suggestion=${items[0]!.id}`, ready(page))
    await expect(change).toBeInViewport({ timeout: 20_000 })
    await holds(() => atText(page).isVisible(), false, 1_000, `the bar at ${viewport.width} pixels`)
    await expect(change).toBeInViewport()
    await expectNoSeriousViolations(page)
    // somebody else writes: still nobody selected anything
    await clientOf(team).call('specs.suggestions.create', { params, body: { kind: 'insert', anchor: { quote: { exact } }, text: ' once more' } })
    await holds(() => atText(page).isVisible(), false, 1_000, 'the bar after a change of somebody else')
    // the keyboard comes into the text, where the change is selected
    await editorContent(page).focus()
    await expect.poll(selected).toContain('days')
    await holds(() => atText(page).isVisible(), false, 500, 'the bar once the text has the focus')
    await page.keyboard.press('Alt+F10')
    await expect(atText(page).getByRole('button').first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(editorContent(page)).toBeFocused()
    // the person's own words, also when they are a part of the change
    await selectText(page, 'The shop')
    await expect(atText(page)).toBeVisible()
    await expectNoSeriousViolations(page)
  }
})

test('on a phone a link to a suggestion shows it in the text, and the list over the text only once it is decided', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, TEAM)
  const { url, requirements } = await shop(team)
  const params = { orgId: team.orgId, documentId: requirements }
  await clientOf(team).call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact: 'ninety days' } }, text: 'thirty days' } })
  const { items } = await clientOf(team).call('specs.suggestions.list', { params, query: { status: 'pending' } })
  const change = page.locator('[data-change-card]')
  const panel = page.locator('[data-frame-part="panel"]')
  await page.setViewportSize({ width: 390, height: 780 })
  // the text and the panel come in another order each time
  for (let load = 1; load <= 4; load++) {
    await openShown(page, team, `${url()}?suggestion=${items[0]!.id}&load=${load}`, ready(page))
    await expect(change).toBeInViewport({ timeout: 20_000 })
    await holds(async () => (await panel.isVisible()) ? 'over the text' : 'away', 'away', 1_500, `the panel, load ${load}`)
  }
  await change.locator('[data-change-decision="accept"]').click()
  await expect(change).toHaveCount(0)
  await openShown(page, team, `${url()}?suggestion=${items[0]!.id}&load=5`, ready(page))
  await expect(page.locator(`[data-suggestions-decided] [data-suggestion-id="${items[0]!.id}"]`)).toBeInViewport({ timeout: 20_000 })
  await expectNoSeriousViolations(page)
})

test('"/" in the text opens the list of what can be added', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, TEAM)
  const { url, requirements } = await shop(team)
  await openShown(page, team, url(), ready(page))
  await caretAtEndOf(page, SENTENCE)
  await page.keyboard.press('Enter')

  // Escape leaves the "/" as text, and a "/" in a word opens nothing
  await page.keyboard.type('/')
  await expect(slash(page)).toBeVisible()
  await expect(editorContent(page)).toBeFocused()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(slash(page)).toHaveCount(0)
  await page.keyboard.type(' and/or')
  await expect(slash(page)).toHaveCount(0)
  await untilStored(team, requirements, (text) => text.includes('/ and/or'), 'the "/" as text')

  // what is typed on narrows it down; the arrows go round; Enter takes it, and nothing of "/tab" is left
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  const all = await slash(page).getByRole('option').count()
  expect(all).toBeGreaterThan(5)
  await page.keyboard.press('ArrowUp')
  await expect(slash(page).getByRole('option').nth(all - 1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(slash(page).getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.type('table')
  await expect(slash(page).getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(slash(page)).toHaveCount(0)
  await expect(editorContent(page).locator('table').or(page.locator('dialog[open]')).first()).toBeVisible()
  expect(await documentText(page)).not.toContain('/table')

  // words that nothing is called: no list, and they are text
  await reloadShown(page, team, ready(page))
  await caretAtEndOf(page, 'I need not fill it again.')
  await page.keyboard.type(' /zebra')
  await expect(slash(page)).toHaveCount(0)
  // with the mouse
  for (let i = 0; i < 'zebra'.length; i++) await page.keyboard.press('Backspace')
  await expect(slash(page)).toBeVisible()
  // it stays while the text is stored and while somebody else writes above it
  const eddie = team.people[EDDIE]!.page
  await openShown(eddie, team, url(), ready(eddie))
  await caretAtEndOf(eddie, SENTENCE)
  await eddie.keyboard.type(' Longer for a guest.')
  await expect(editorContent(page)).toContainText('Longer for a guest.')
  await holds(() => slash(page).isVisible(), true, 1_000, 'the list')
  // its line is the one with the "/", the last of a paragraph that breaks into two where the letters are wide
  const lastLine = editorContent(page).locator('p', { hasText: 'I need not fill it again.' }).evaluate((paragraph) => {
    const words = document.createRange()
    words.selectNodeContents(paragraph)
    const { y, height } = [...words.getClientRects()].at(-1)!
    return { y, height }
  })
  const [own, line] = await Promise.all([slash(page).boundingBox(), lastLine])
  expect(Math.min(Math.abs(own!.y + own!.height - line.y), Math.abs(own!.y - line.y - line.height)), 'the list is at its line, above or below').toBeLessThan(12)
  await slash(page).locator('[data-document-action="design-docs.mention"]').click()
  await expect(slash(page)).toHaveCount(0)
  await expect(page.locator('[data-mention-query]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editorContent(page)).toBeFocused()
  expect(await documentText(page)).toContain('I need not fill it again.')
  expect(await documentText(page)).not.toContain('again. /')
})

test('who may do less finds less, and nothing that would fail: Viewer, guest, Admin', async ({ page, browser, specsTeam }) => {
  test.setTimeout(200_000)
  const team = await specsTeam(browser, TEAM)
  const { url, project } = await shop(team)
  const victor = team.people[VICTOR]!.page
  await openShown(victor, team, url(), ready(victor))
  await expect(bar(victor).locator('[data-document-action="shares.share"]')).toHaveCount(0)
  await dots(victor).click()
  await expect(menu(victor)).toBeVisible()
  for (const marker of ['[data-item-rename]', '[data-item-delete]', '[data-part-move]', '[data-name-current-version]', '[data-step-action]', '[data-approval-policy-open]', '[data-add-contract]', '[data-repo-export]', '[data-document-action="tables.insert"]', '[data-mode="editing"]:not([aria-disabled="true"])', '[data-mode="suggesting"]:not([aria-disabled="true"])']) await expect(entry(victor, marker), marker).toHaveCount(0)
  for (const marker of ['[data-bar-entry="history"]', '[data-copy-link]', '[data-document-action="doc-files.download"]']) await expect(entry(victor, marker), marker).toHaveCount(1)
  await victor.keyboard.press('Escape')
  await selectText(victor, 'ninety days')
  await expect(atText(victor).locator('[data-document-action="comments.new"], [data-selection-mark]')).toHaveCount(0)

  // an Admin of the organisation deletes; an Editor renames and does not
  const adam = team.people[ADAM]!.page
  await openShown(adam, team, url(), ready(adam))
  await dots(adam).click()
  await expect(entry(adam, '[data-item-delete="spec"]')).toHaveCount(1)
  await expect(entry(adam, '[data-approval-policy-open]')).toHaveCount(1)
  await adam.keyboard.press('Escape')
  const eddie = team.people[EDDIE]!.page
  await openShown(eddie, team, url(), ready(eddie))
  await dots(eddie).click()
  await expect(entry(eddie, '[data-item-rename="spec"]')).toHaveCount(1)
  await expect(entry(eddie, '[data-item-delete], [data-approval-policy-open]')).toHaveCount(0)
  await eddie.keyboard.press('Escape')

  // a guest of the project comments, and gets no Share and no agent; the documents beside this one are theirs to read
  const email = newAddress('gita')
  const invited = await clientOf(team).call('specs.guests.invite', { params: { orgId: team.orgId, projectId: project.id }, body: { email, wholeProject: true, role: 'commenter', endsOn: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10) } })
  if (invited.result !== 'invited') throw new Error('was a guest already')
  const visit = await newGuest(browser, email)
  const guest = visit.page
  await signInNew(guest, email, '/account')
  await guest.goto(invited.acceptUrl)
  signedInNow(visit)
  await guest.locator('[data-guest-open]').click()
  await expect(guest.locator('[data-guest-open]')).toHaveCount(0)
  await guest.goto(url())
  await expect(ready(guest)).toBeVisible({ timeout: 30_000 })
  await expect(bar(guest).locator('[data-document-action], [data-connections-button]')).toHaveCount(0)
  await commentsBeside(guest)
  await dots(guest).click()
  await expect(menu(guest)).toBeVisible()
  await expect(entry(guest, '[data-item-rename], [data-item-delete], [data-part-move], [data-step-action], [data-approval-policy-open], [data-request-ask], [data-repo-export], [data-document-action^="agent."], [data-document-action="shares.share"]')).toHaveCount(0)
  await guest.keyboard.press('Escape')
  await selectText(guest, 'ninety days')
  expect(await selectionActions(guest)).toEqual(['comments.new'])
  expect(visit.refused).toEqual([])

  await expect(bar(page)).toHaveCount(0)
})

test('the server refuses, and answers that take three seconds: said at the bar, once, and the text stays', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, TEAM)
  const { url, requirements } = await shop(team)
  await openShown(page, team, url(), ready(page))
  await caretAtEndOf(page, SENTENCE)
  await page.keyboard.type(' Unsent words.')

  // what Compare asks for; the tab History reads more of them, for its counter
  const versions = new RegExp(`/documents/${requirements}/versions\\?limit=2$`)
  const asked: string[] = []
  consoleGuard.allow(/status of 503/)
  await page.route(versions, async (route) => {
    asked.push(route.request().method())
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Not now' } }) })
  })
  await press(page, '[data-bar-entry="compare"]')
  await expect(bar(page).locator('[data-action-failure]')).toBeVisible()
  await expect(bar(page).getByRole('alert')).not.toBeEmpty()
  await expect(editorContent(page)).toContainText('Unsent words.')
  await expectNoSeriousViolations(page)
  expect(asked.length).toBeGreaterThan(0)
  await page.unroute(versions)

  // three seconds: it is said, a second press does nothing, and the message goes
  let count = 0
  await page.route(versions, async (route) => {
    count++
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue()
  })
  await press(page, '[data-bar-entry="compare"]')
  await expect(bar(page).locator('[data-action-failure]')).toHaveCount(0)
  await expect(bar(page).locator('[data-action-waits]')).toBeVisible()
  await dots(page).click()
  await expect(entry(page, '[data-bar-entry="compare"]')).toHaveAttribute('aria-disabled', 'true')
  await entry(page, '[data-bar-entry="compare"]').click({ force: true })
  await page.keyboard.press('Escape')
  await expect(bar(page).locator('[data-action-waits]')).toHaveCount(0, { timeout: 15_000 })
  expect(count).toBe(1)
  await untilStored(team, requirements, (text) => text.includes('Unsent words.'), 'the text')
})

test('a phone, the keyboard and long words: the menu fits, everything is 44 pixels high, the phases stand below the text', async ({ browser, specsTeam }) => {
  test.setTimeout(200_000)
  const team = await specsTeam(browser, TEAM)
  const { url, spec } = await shop(team)
  const long = 'Donaudampfschifffahrtsgesellschaftskapitänswarenkorbaufbewahrungsfristverlängerungsantrag'
  await clientOf(team).call('specs.specs.update', { params: { orgId: team.orgId, specId: spec.id }, body: { title: long } })
  const context = await browser.newContext({ storageState: await team.owner.page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  try {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await openShown(page, {}, url(), ready(page))
      expect(await sideways(page)).toBe(0)
      // below the text, on one line, with the three words whole
      const line = (await page.locator('.frame-phases').boundingBox())!
      const text = (await page.locator('[data-frame-scroll]').boundingBox())!
      expect(line.y).toBeGreaterThanOrEqual(text.y + text.height - 1)
      for (const box of await phases(page).evaluateAll((all) => all.map((one) => one.firstElementChild!).map((word) => ({ height: word.getBoundingClientRect().height, isCut: word.scrollWidth > word.clientWidth })))) expect(box).toEqual({ height: 44, isCut: false })

      await dots(page).tap()
      await expect(menu(page)).toBeVisible()
      const entries = await menu(page).locator('[role^="menuitem"]').evaluateAll((all) => all.map((one) => { const box = one.getBoundingClientRect(); return { words: one.textContent, height: Math.round(box.height), left: box.left, right: box.right, isCut: one.scrollWidth > one.clientWidth } }))
      expect(entries.length).toBeGreaterThan(20)
      expect(entries.filter((one) => one.height < 44 || one.left < 0 || one.right > width || one.isCut)).toEqual([])
      expect(await sideways(page)).toBe(0)
      await expectNoSeriousViolations(page)
      await page.keyboard.press('Escape')
      await expect(menu(page)).toHaveCount(0)
    }
    await phases(page).nth(1).getByRole('link').tap()
    await expect(page.locator('[data-phase-line] [aria-current="page"]')).toHaveText('Design')
  } finally {
    await context.close()
  }
})

test('Shift+F10 on the name, a second tab, and dark', async ({ page, browser, context, specsTeam }) => {
  test.setTimeout(200_000)
  const team = await specsTeam(browser, TEAM)
  const { url, requirements } = await shop(team)
  await openShown(page, team, url(), ready(page))
  const name = page.locator('h1[data-names-page]')
  await name.focus()
  await page.keyboard.press('Shift+F10')
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(name).toBeFocused()

  // a second tab shows the same state
  await lockDocument(team, requirements, 'approved')
  const second = await context.newPage()
  await openShown(second, team, url(), ready(second))
  await reloadShown(page, team, ready(page))
  for (const one of [page, second]) await expect(card(one, 'locked')).toBeVisible()
  await second.close()

  await page.emulateMedia({ colorScheme: 'dark' })
  await dots(page).click()
  await expect(menu(page)).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await lockDocument(team, requirements, 'none')
  await reloadShown(page, team, ready(page))
  await selectText(page, 'ninety days')
  await expect(atText(page)).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.emulateMedia({ colorScheme: 'light' })

  await expect(bar(page)).toBeVisible()
  await expect(page.locator('[data-document-toolbar]')).toHaveCount(0)
  await runDocumentAction(page, 'doc-files.download')
  await expect(dialog(page, 'document-file')).toBeVisible()
})
