/**
 * EDT-2's review bar on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). Suggestions are made by
 * people over SPC-04's route (Ben, an Editor, and Mia, a Commenter), so no model or runner is needed:
 *
 * - AC1, AC2, AC4: with 9 pending suggestions the bar shows "1 / 9"; Next moves the outline, the selection and the
 *   scroll to the second and says "Suggestion 2 of 9, by …, replaces “…” with “…”."; the keys move from the bar
 *   (Alt+] and Alt+[) and from the document; Alt+Enter accepts the one shown and moves to the next; in the document
 *   Alt+Backspace rejects the suggestion the selection is in, and does nothing to a caret outside one; a double click on
 *   Accept decides once. The author filter is the panel's too, stays in the address and through a reload. axe, and the
 *   bar at 320 px.
 * - Roles: a Viewer and a Commenter step and filter but have no Accept or Reject, and Alt+Enter decides nothing; on an
 *   approved document Accept asks first, Cancel puts the focus back, and Reopen and accept decides.
 * - Two people decide the same suggestion at once: it is decided once, the other bar says someone already decided it
 *   (with no Retry, which would only be refused again) and shows the next; a suggestion the person just typed in
 *   Suggesting mode is the one the bar shows once it is listed, and Alt+Backspace there rejects it.
 * - AC3: **Next document** opens the next document with pending suggestions under the same filter (the author in the
 *   address), skips documents without any, wraps from the last to the first, works after the last one here is decided
 *   (the bar keeps the filter while the panel lists the others again), and says when no other document has any; Back
 *   returns to the document before with its filter.
 *
 * This is the bar of the screens of before, and stays with them in a run that has the new screens on (`onScreensOfBefore`): there the
 * same steps are at the foot of the text (RVW-5, `specs-review-dock.e2e.ts`). It goes with the switch (#1883).
 */
import type { Page } from '@playwright/test'
import type { Suggestion } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { approvedNotice } from './support/document-actions.ts'
import { caretAtEndOf, editorSpec, lockDocument, openDocument, seedDocument, SPEC_NAME, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, createSpec, documentCalled, expect, HAS_NEW_SCREENS, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const BEN = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const NATO = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India'] as const
const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'Alpha one. Bravo two. Charlie three. Delta four. Echo five.', '', 'Foxtrot six. Golf seven. Hotel eight. India nine.', ''].join('\n')

async function onScreensOfBefore(made: Promise<SpecsTeam>): Promise<SpecsTeam> {
  const team = await made
  if (HAS_NEW_SCREENS) await setNewScreens(team, false)
  return team
}

const bar = (page: Page) => page.locator('[data-review-bar]')
const counter = (page: Page) => bar(page).locator('[data-review-counter]')
const announcement = (page: Page) => bar(page).locator('[data-review-announcement]')
const nextButton = (page: Page) => bar(page).locator('[data-review-next]')
const acceptButton = (page: Page) => bar(page).locator('[data-review-accept]')
const nextDocument = (page: Page) => bar(page).locator('[data-review-next-document]')
/** The text the bar's outline covers in the document (a replacement: its deleted and inserted text). */
const outlined = (page: Page) => page.locator('[data-spec-editor-content] [data-review-current]').allTextContents().then((texts) => texts.join(''))

async function pending(team: SpecsTeam, documentId: string): Promise<Suggestion[]> {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
}

/** `email` suggests replacing `word` with it in capitals. */
async function suggest(team: SpecsTeam, email: string, documentId: string, word: string): Promise<Suggestion> {
  return clientOf(team, team.people[email]!).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact: word } }, text: word.toUpperCase() } })
}

async function nineSuggestions(team: SpecsTeam, roles: Record<string, 'editor' | 'commenter' | 'viewer'>): Promise<{ target: EditorSpec; documentId: string; byWord: Map<string, Suggestion> }> {
  const target = await editorSpec(team, roles, 'RB')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const byWord = new Map<string, Suggestion>()
  // made out of order: the bar follows the document
  for (const word of ['India', 'Bravo', 'Echo', 'Alpha', 'Hotel', 'Charlie', 'Foxtrot', 'Golf', 'Delta'] as const) {
    const by = NATO.indexOf(word) % 2 === 0 ? BEN : MIA
    byWord.set(word, await suggest(team, by, documentId, word))
  }
  return { target, documentId, byWord }
}

/** The text selected in the editor. */
const selectedText = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: { state: { selection: { from: number; to: number }; doc: { textBetween(a: number, b: number): string } } } }) | null
    const s = el?.editor?.state.selection
    return s && el?.editor ? el.editor.state.doc.textBetween(s.from, s.to) : ''
  })
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const said = (record: Suggestion, index: number, total: number) => en('specs.suggestions.review.describeReplace', { index, total, name: record.authorName ?? '', before: record.beforeText, after: record.afterText })

test('AC1, AC2, AC4: 1 / 9, Next moves the selection and scroll to the second and says so; keys in the bar and the document; Accept by keyboard moves on; the filter is the panel\'s', async ({ browser, specsTeam }) => {
  const team = await onScreensOfBefore(specsTeam(browser, [{ email: BEN, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }]))
  const { target, documentId, byWord } = await nineSuggestions(team, { [BEN]: 'editor', [MIA]: 'commenter' })
  const owner = team.owner.page
  await owner.setViewportSize({ width: 1280, height: 600 })
  await openDocument(owner, team, target, 'requirements')

  // AC1: "1 / 9", the first outlined
  await expect(counter(owner)).toHaveText('1 / 9', { timeout: 15_000 })
  await expect(bar(owner).locator('[data-review-position]')).toHaveText(en('specs.suggestions.review.counterLabel', { index: 1, total: 9 }))
  await expect.poll(() => outlined(owner)).toContain('ALPHA')
  // Next: the second, selected, scrolled to and said (AC4); the focus stays on the button
  await nextButton(owner).click()
  await expect(counter(owner)).toHaveText('2 / 9')
  await expect.poll(() => outlined(owner)).toContain('BRAVO')
  await expect(owner.locator('[data-review-current]').first()).toBeInViewport()
  await expect(announcement(owner)).toHaveText(said(byWord.get('Bravo')!, 2, 9))
  expect(said(byWord.get('Bravo')!, 2, 9)).toBe(`Suggestion 2 of 9, by ${byWord.get('Bravo')!.authorName}, replaces “Bravo” with “BRAVO”.`)
  await expect(nextButton(owner)).toBeFocused()
  if (process.env.REVIEW_BAR_SHOTS) await owner.screenshot({ path: `${process.env.REVIEW_BAR_SHOTS}/bar-desktop.png` })

  // the keys from the bar
  await owner.keyboard.press('Alt+BracketRight')
  await expect(counter(owner)).toHaveText('3 / 9')
  await owner.keyboard.press('Alt+BracketLeft')
  await expect(counter(owner)).toHaveText('2 / 9')

  // AC2: Alt+Enter accepts the one shown and moves to the next
  await owner.keyboard.press('Alt+Enter')
  await expect(counter(owner)).toHaveText('2 / 8')
  await expect.poll(async () => (await pending(team, documentId)).map((s) => s.id)).not.toContain(byWord.get('Bravo')!.id)
  await expect.poll(() => outlined(owner)).toContain('CHARLIE')
  await expect(announcement(owner)).toHaveText(`${en('specs.suggestions.review.accepted')} ${said(byWord.get('Charlie')!, 2, 8)}`)
  await expect(nextButton(owner)).toBeFocused()

  // from the document: a caret outside any suggestion; Alt+] moves there, Alt+Backspace rejects the one selected
  await caretAtEndOf(owner, 'Introduction')
  await owner.keyboard.press('Alt+BracketRight')
  await expect(counter(owner)).toHaveText('3 / 8')
  await expect.poll(() => outlined(owner)).toContain('DELTA')
  // from the document the editor keeps the focus, and the suggestion's text is selected there
  await expect(owner.locator('[data-spec-editor-content]')).toBeFocused()
  expect(await selectedText(owner)).toContain('DELTA')
  await owner.keyboard.press('Alt+Backspace')
  await expect(counter(owner)).toHaveText('3 / 7')
  await expect.poll(async () => (await pending(team, documentId)).length).toBe(7)
  expect((await pending(team, documentId)).map((s) => s.id)).not.toContain(byWord.get('Delta')!.id)
  // a caret outside a suggestion: Alt+Enter and Alt+Backspace are the editor's, nothing is decided
  await caretAtEndOf(owner, 'Introduction')
  await owner.keyboard.press('Alt+Enter')
  await holds(async () => (await pending(team, documentId)).length, 7, 1500, 'the pending suggestions')
  await expect(counter(owner)).toHaveText('3 / 7')

  // a double click on Accept decides one suggestion
  await acceptButton(owner).dblclick()
  await expect.poll(async () => (await pending(team, documentId)).length).toBe(6)
  await holds(async () => (await pending(team, documentId)).length, 6, 1500, 'the pending suggestions')
  await expect(counter(owner)).toHaveText('3 / 6')

  // the author filter: Mia's alone (Foxtrot and Hotel are left), in the address, the panel's too, through a reload
  const mia = team.people[MIA]!.userId
  await bar(owner).locator('[data-review-author]').selectOption(mia)
  await expect(counter(owner)).toHaveText('1 / 2')
  await expect(owner).toHaveURL(new RegExp(`[?&]author=${mia}`))
  await openPanel(owner, 'suggestions')
  await expect(owner.locator('#spec-suggestions-author')).toHaveValue(mia)
  await expect(owner.locator('[data-suggestions-panel] [data-suggestion-id][data-suggestion-source]')).toHaveCount(2)
  await expectNoSeriousViolations(owner)
  await owner.reload()
  await expect(owner.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(counter(owner)).toHaveText('1 / 2', { timeout: 15_000 })
  await expect(bar(owner).locator('[data-review-author]')).toHaveValue(mia)
  // Everyone again: the address forgets the author
  await bar(owner).locator('[data-review-author]').selectOption('')
  await expect(counter(owner)).toHaveText('1 / 6')
  await expect(owner).not.toHaveURL(/author=/)

  // 320 px: the bar wraps, nothing is cut off, and it is still usable by keyboard
  await owner.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() => bar(owner).evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  // the only document with suggestions: no other one to go to, and the bar says so
  await expect(bar(owner).locator('[data-review-no-next]')).toHaveText(en('specs.suggestions.review.noNextDocument'))
  for (const part of ['[data-review-previous]', '[data-review-next]', '[data-review-accept]', '[data-review-reject]', '[data-review-author]', '[data-review-source]', '[data-review-no-next]']) {
    const box = await bar(owner).locator(part).boundingBox()
    expect(box, part).not.toBeNull()
    expect(box!.x + box!.width, part).toBeLessThanOrEqual(320)
  }
  await nextButton(owner).focus()
  await owner.keyboard.press('Alt+BracketRight')
  await expect(counter(owner)).toHaveText('2 / 6')
  if (process.env.REVIEW_BAR_SHOTS) await bar(owner).screenshot({ path: `${process.env.REVIEW_BAR_SHOTS}/bar-320.png` })
  await expectNoSeriousViolations(owner)
})

test('roles: a Viewer and a Commenter step but cannot decide; an approved document asks first, Cancel puts the focus back', async ({ browser, specsTeam }) => {
  const team = await onScreensOfBefore(specsTeam(browser, [{ email: BEN, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }]))
  const { target, documentId } = await nineSuggestions(team, { [BEN]: 'editor', [MIA]: 'commenter', [VIEWER]: 'viewer' })

  for (const email of [VIEWER, MIA]) {
    const page = team.people[email]!.page
    await openDocument(page, team, target, 'requirements')
    await expect(counter(page)).toHaveText('1 / 9', { timeout: 15_000 })
    await expect(acceptButton(page)).toHaveCount(0)
    await expect(bar(page).locator('[data-review-reject]')).toHaveCount(0)
    await nextButton(page).click()
    await expect(counter(page)).toHaveText('2 / 9')
    await page.keyboard.press('Alt+Enter')
    await page.keyboard.press('Alt+Backspace')
    await holds(async () => (await pending(team, documentId)).length, 9, 1500, `the pending suggestions after ${email}'s keys`)
    await expectNoSeriousViolations(page)
  }

  // an approved document: Accept asks, naming the file; Cancel puts the focus back; Reopen and accept decides
  await lockDocument(team, documentId, 'approved')
  const owner = team.owner.page
  await openDocument(owner, team, target, 'requirements')
  await expect(approvedNotice(owner)).toBeVisible()
  await expect(counter(owner)).toHaveText('1 / 9', { timeout: 15_000 })
  await acceptButton(owner).focus()
  await owner.keyboard.press('Enter')
  const ask = bar(owner).locator('[data-review-reopen="accept"]')
  await expect(ask).toContainText(en('specs.suggestions.panel.reopenOnAccept', { file: documentCalled('requirements') }))
  await expect(ask.locator('[data-review-reopen-yes]')).toBeFocused()
  await owner.keyboard.press('Tab')
  await owner.keyboard.press('Enter')
  await expect(ask).toHaveCount(0)
  await expect(acceptButton(owner)).toBeFocused()
  expect((await pending(team, documentId)).length).toBe(9)
  await owner.keyboard.press('Alt+Enter')
  await expect(ask).toBeVisible()
  await ask.locator('[data-review-reopen-yes]').click()
  await expect(counter(owner)).toHaveText('1 / 8', { timeout: 15_000 })
  await expect.poll(async () => (await pending(team, documentId)).length).toBe(8)
  await expect(acceptButton(owner)).toBeFocused()
})

test('two people decide the same suggestion at once: one decides it, the other is told with no Retry; a suggestion just typed is the one Alt+Backspace rejects', async ({ browser, specsTeam, consoleGuard }) => {
  const team = await onScreensOfBefore(specsTeam(browser, [{ email: BEN, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }]))
  const { target, documentId, byWord } = await nineSuggestions(team, { [BEN]: 'editor', [MIA]: 'commenter' })
  const owner = team.owner.page
  const ben = team.people[BEN]!.page
  // the later decision is refused (409 already_decided), and its page logs the failed request
  consoleGuard.allow(/status of 409/)
  team.people[BEN]!.consoleGuard.allow(/status of 409/)
  for (const page of [owner, ben]) {
    await openDocument(page, team, target, 'requirements')
    await expect(counter(page)).toHaveText('1 / 9', { timeout: 15_000 })
  }
  // both Accepts leave before either is answered, so both are for Alpha
  let arrived = 0
  let release = () => {}
  const both = new Promise<void>((resolve) => (release = resolve))
  for (const page of [owner, ben]) {
    await page.route('**/suggestions/*/accept', async (route) => {
      if (++arrived === 2) release()
      await both
      await route.continue()
    })
  }
  await Promise.all([acceptButton(owner).click(), acceptButton(ben).click()])
  await expect.poll(async () => (await pending(team, documentId)).length).toBe(8)
  expect((await pending(team, documentId)).some((r) => r.id === byWord.get('Alpha')!.id)).toBe(false)
  const errors = (page: Page) => bar(page).locator('[data-review-error]')
  await expect.poll(async () => (await errors(owner).count()) + (await errors(ben).count())).toBe(1)
  const told = (await errors(owner).count()) === 1 ? owner : ben
  await expect(errors(told)).toContainText(en('specs.suggestions.errors.alreadyDecided'))
  await expect(bar(told).locator('[data-review-retry]')).toHaveCount(0)
  for (const page of [owner, ben]) {
    await page.unroute('**/suggestions/*/accept')
    // both show Bravo, the one after Alpha
    await expect(counter(page)).toHaveText('1 / 8', { timeout: 15_000 })
  }
  // a step clears the sentence (it was about the one shown before)
  await nextButton(told).click()
  await expect(counter(told)).toHaveText('2 / 8')
  await expect(errors(told)).toHaveCount(0)

  // Suggesting mode: the owner types a suggestion; the bar shows it once it is listed, and Alt+Backspace rejects it
  await owner.keyboard.press('Control+Alt+KeyS')
  await expect(owner.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await caretAtEndOf(owner, 'nine.')
  await owner.keyboard.type(' Juliett ten.')
  await expect(counter(owner)).toHaveText('9 / 9', { timeout: 15_000 })
  await expect.poll(() => outlined(owner)).toBe(' Juliett ten.')
  // its record (the text comes with the next Markdown copy): the one pending that nobody made through the route
  const made = new Set([...byWord.values()].map((r) => r.id))
  const typed = (await pending(team, documentId)).find((r) => !made.has(r.id))
  expect(typed?.authorUserId).toBe(team.owner.userId)
  await owner.keyboard.press('Alt+Backspace')
  // the one before it is shown: India
  await expect(counter(owner)).toHaveText('8 / 8', { timeout: 15_000 })
  await expect.poll(async () => (await pending(team, documentId)).some((r) => r.id === typed!.id)).toBe(false)
  expect((await pending(team, documentId)).length).toBe(8)
})

test('AC3: Next document opens the next document with pending suggestions under the same filter, wraps, and says when there is none', async ({ browser, specsTeam }) => {
  const team = await onScreensOfBefore(specsTeam(browser, [{ email: BEN, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }]))
  const target = await editorSpec(team, { [BEN]: 'editor', [MIA]: 'commenter' }, 'ND')
  const second = await createSpec(team, target.project.id, { name: 'Second spec', type: 'feature' })
  const docs = {
    requirements: target.documents.requirements!,
    design: target.documents.design!,
    tasks: target.documents.tasks!,
    secondRequirements: second.documents.find((d) => d.kind === 'requirements')!.id,
  }
  await seedDocument(team, docs.requirements, REQUIREMENTS)
  await seedDocument(team, docs.design, '# Design Document\n\nThe lock lasts ten minutes.\n')
  await seedDocument(team, docs.tasks, '# Implementation Plan\n\n- [ ] 1. Add the lockout timer\n')
  await seedDocument(team, docs.secondRequirements, '# Requirements Document\n\nA second spec line.\n')
  await suggest(team, BEN, docs.requirements, 'Alpha')
  const miasHere = await suggest(team, MIA, docs.requirements, 'Bravo')
  await suggest(team, MIA, docs.design, 'lock')
  await suggest(team, BEN, docs.tasks, 'timer')
  await suggest(team, BEN, docs.secondRequirements, 'second')

  const owner = team.owner.page
  const ben = team.people[BEN]!.userId
  const mia = team.people[MIA]!.userId
  await openDocument(owner, team, target, 'requirements')
  await expect(counter(owner)).toHaveText('1 / 2', { timeout: 15_000 })
  await bar(owner).locator('[data-review-author]').selectOption(ben)
  await expect(counter(owner)).toHaveText('1 / 1')
  // Ben's next document: the tasks (the design has none of his), named on the button
  await expect(nextDocument(owner)).toHaveAttribute('aria-label', new RegExp(`^${escaped(en('specs.suggestions.review.nextDocumentTo', { name: `${SPEC_NAME} › ` }))}`))
  await nextDocument(owner).click()
  await expect(owner).toHaveURL(new RegExp(`${escaped(specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'tasks'))}\\?author=${ben}$`))
  await expect(owner.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(counter(owner)).toHaveText('1 / 1', { timeout: 15_000 })
  await expect(bar(owner)).toBeFocused()
  await expect(bar(owner).locator('[data-review-author]')).toHaveValue(ben)
  await expect.poll(() => outlined(owner)).toContain('TIMER')
  // then the second spec, then around to the first spec's requirements
  await nextDocument(owner).click()
  await expect(owner).toHaveURL(new RegExp(`/s/${second.slug}/requirements\\?author=${ben}$`))
  await expect(counter(owner)).toHaveText('1 / 1', { timeout: 30_000 })
  await nextDocument(owner).click()
  await expect(owner).toHaveURL(new RegExp(`/s/${target.spec.slug}/requirements\\?author=${ben}$`))
  await expect(counter(owner)).toHaveText('1 / 1', { timeout: 30_000 })
  // Back: the second spec again, with its filter
  await owner.goBack()
  await expect(owner).toHaveURL(new RegExp(`/s/${second.slug}/requirements\\?author=${ben}$`))
  await expect(counter(owner)).toHaveText('1 / 1', { timeout: 30_000 })
  // decide the last one here: the bar stays, says so, and Next document still goes on
  await acceptButton(owner).click()
  await expect(counter(owner)).toHaveText('0 / 0')
  await expect(bar(owner).locator('[data-review-empty]')).toHaveText(en('specs.suggestions.review.noneHere'))
  await expect(announcement(owner)).toHaveText(`${en('specs.suggestions.review.accepted')} ${en('specs.suggestions.review.noneLeft')}`)
  await nextDocument(owner).click()
  await expect(owner).toHaveURL(new RegExp(`/s/${target.spec.slug}/requirements\\?author=${ben}$`))
  // the last of Ben's here too: the bar keeps his filter with none here, the panel lists Mia's again (SPC-04)
  await expect(counter(owner)).toHaveText('1 / 1', { timeout: 30_000 })
  await acceptButton(owner).click()
  await expect(counter(owner)).toHaveText('0 / 0')
  await expect(bar(owner).locator('[data-review-author]')).toHaveValue(ben)
  await openPanel(owner, 'suggestions')
  await expect(owner.locator('[data-suggestions-panel] [data-suggestion-id][data-suggestion-source]')).toHaveCount(1)
  await expect(owner.locator('[data-suggestions-panel] [data-suggestion-id][data-suggestion-source]').first()).toHaveAttribute('data-suggestion-id', miasHere.id)

  // Mia's: the requirements and the design; once the requirements' is rejected, the design is the only one
  await openDocument(owner, team, target, 'design', `?author=${mia}`)
  await expect(counter(owner)).toHaveText('1 / 1', { timeout: 15_000 })
  await expect(nextDocument(owner)).toBeVisible()
  await clientOf(team).call('specs.suggestions.reject', { params: { orgId: team.orgId, suggestionId: miasHere.id } })
  await nextDocument(owner).click()
  await expect(bar(owner).locator('[data-review-no-next]')).toHaveText(en('specs.suggestions.review.noNextDocument'))
  await expect(announcement(owner)).toHaveText(en('specs.suggestions.review.noNextDocument'))
  await expect(owner).toHaveURL(new RegExp(`/design\\?author=${mia}$`))
  await expectNoSeriousViolations(owner)
})
