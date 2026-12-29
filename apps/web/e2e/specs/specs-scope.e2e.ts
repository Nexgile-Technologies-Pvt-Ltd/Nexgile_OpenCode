/**
 * SCP-11's page **Scope** on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). The order and the line
 * are worked out by hand in packages/spec-model/src/__tests__/scope.test.ts; here is what a person does with them.
 *
 * - The board with the pointer: a card is dragged into another column and is there after a reload; the days there are,
 *   the line, what it leaves out, **Take this cut** and back.
 * - The board with the keyboard alone: from the page to a card, **Move to…**, **Change** with an effort, who said so and a
 *   requirement it needs, and the focus back on the card.
 * - Two people at once: what each of them does shows for the other, and of two who change the same field the second is
 *   told, with their other changes kept.
 * - "Not now" in the documents: the mark after the heading, no work item, no missing task.
 * - A release: its own board, what it recorded, and what is decided differently since.
 * - Who may do what, the switch, 320 px and axe.
 */
import type { Locator, Page } from '@playwright/test'
import type { ScopeBoard, ScopeFields } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { pickWithArrow } from '../support/select.ts'
import { en } from '../support/session-checks.ts'
import { showTab } from './support/side-panel.ts'
import { editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, HAS_NEW_SCREENS, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { pressTool } from './support/own-bar.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIC = 'viewer@acme.test'
const ADAM = 'admin@acme.test'

const TITLES = ['Pay by card', 'Pay by invoice', 'Collect points <b>now</b>', 'Print a receipt', 'Rückgabe 🧾 im Laden']
const REQUIREMENTS = `# Requirements Document\n\n## Introduction\n\nA till.\n\n## Requirements\n\n${TITLES.map((title, i) => `### Requirement ${i + 1}: ${title.replace(/[<>]/g, (c) => `\\${c}`)}\n\n**User Story:** As a customer, I want this.\n\n#### Acceptance Criteria\n\n1. WHEN a customer asks for number ${i + 1} THEN THE till SHALL answer.\n`).join('\n')}`
const TASKS = ['# Implementation Plan', '', '- [ ] 1. Cards', '  - _Requirements: 1.1_', '- [ ] 2. Invoices', '  - _Requirements: 2.1_', '- [ ] 3. Points', '  - _Requirements: 3.1_', ''].join('\n')

const scopePath = (team: SpecsTeam, target: EditorSpec, query = '') => `${specsPaths.project(team.orgSlug, target.project.key)}/scope${query}`
const card = (page: Page, id: string) => page.locator(`[data-scope-card="${id}"]`)
const column = (page: Page, id: string) => page.locator(`[data-scope-column="${id}"]`)
const cardsOf = (page: Page, id: string) => column(page, id).locator('[data-scope-card]').evaluateAll((cards) => cards.map((c) => c.getAttribute('data-scope-card')))
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => dialog(page, 'scope-change').locator(`[data-scope-field="${name}"]`)
const said = (page: Page) => page.locator('[data-scope-said]')

const openBoard = (page: Page, team: SpecsTeam, target: EditorSpec) => openShown(page, team, scopePath(team, target), page.locator('[data-scope-board]'))
/** The new screens have the days, the date and the cut behind the button above the board. */
const openPlan = async (page: Page) => {
  if (HAS_NEW_SCREENS) await page.locator('[data-scope-plan-toggle][aria-expanded="false"]').click()
}
const params = (team: SpecsTeam, target: EditorSpec) => ({ orgId: team.orgId, projectId: target.project.id })
const readBoard = (team: SpecsTeam, target: EditorSpec): Promise<ScopeBoard> => clientOf(team).call('specs.scope.get', { params: params(team, target), query: { specId: target.spec.id } })
const importances = async (team: SpecsTeam, target: EditorSpec) => Object.fromEntries((await readBoard(team, target)).requirements.map((r) => [r.anchor, r.importance]))

async function till(team: SpecsTeam, key: string, roles: Parameters<typeof editorSpec>[1], tasks = false): Promise<EditorSpec> {
  const target = await editorSpec(team, roles, key)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  if (tasks) await seedDocument(team, target.documents.tasks!, TASKS)
  return target
}

/** What the owner says about requirements, without the page. */
async function decide(team: SpecsTeam, target: EditorSpec, what: Record<string, ScopeFields>): Promise<void> {
  const now = new Map((await readBoard(team, target)).requirements.map((r) => [r.anchor, r]))
  for (const [anchor, set] of Object.entries(what)) {
    const r = now.get(anchor)!
    const was = { importance: r.importance, value: r.value, effort: r.effort, saidBy: r.saidBy }
    await clientOf(team).call('specs.scope.set', { params: params(team, target), body: { documentId: r.documentId, anchor, title: r.title, set, was: Object.fromEntries(Object.keys(set).map((k) => [k, was[k as keyof typeof was]])) } })
  }
}

/** Drags `from` onto `to` as a person does: the library starts after five pixels. */
async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  await page.mouse.move(a.x + a.width - 14, a.y + 14)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width - 4, a.y + 24, { steps: 4 })
  await page.mouse.move(b.x + b.width / 2, b.y + 70, { steps: 12 })
}

/** Nothing of the page or of the open dialog scrolls sideways; the board's own columns do, in their region. */
async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('dialog[open]')].map((el) => (el ? el.scrollWidth - el.clientWidth : 0)).filter((n) => n > 1))).toEqual([])
}

test('with the pointer: cards are dragged, the days draw the line, and a cut is taken and taken back', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie } = team.people[EDDIE]!
  await eddie.setViewportSize({ width: 1720, height: 1000 })
  const target = await till(team, 'TIL', { [EDDIE]: 'editor' })

  await test.step('nothing is sorted yet, and a title is only text', async () => {
    await openBoard(eddie, team, target)
    expect(await cardsOf(eddie, 'unsorted')).toEqual(['1', '2', '3', '4', '5'])
    await expect(card(eddie, '3')).toContainText('Collect points <b>now</b>')
    await expect(card(eddie, '5')).toContainText(TITLES[4]!)
    await expect(column(eddie, 'unsorted').locator('[data-scope-apart]')).toHaveText(en('specs.scope.apart_other', { count: 5 }))
    await expect(eddie.locator('[data-scope-cut]')).toHaveCount(0)
    await expectNoSeriousViolations(eddie)
  })

  await test.step('a card goes where it is dropped, and stays there after a reload', async () => {
    await drag(eddie, card(eddie, '1'), column(eddie, 'must'))
    await expect(eddie.locator('[data-scope-overlay]')).toContainText('Pay by card')
    await eddie.mouse.up()
    await expect(column(eddie, 'must').locator('[data-scope-card="1"]')).toBeVisible()
    await expect(said(eddie)).toHaveText(en('specs.scope.said.moved', { name: 'Requirement 1', column: en('specs.scope.column.must') }))
    await reloadShown(eddie, team, eddie.locator('[data-scope-board]'))
    expect(await cardsOf(eddie, 'must')).toEqual(['1'])
    // let go beside every column: it stays where it was
    await drag(eddie, card(eddie, '1'), column(eddie, 'could'))
    await eddie.keyboard.press('Escape')
    await eddie.mouse.up()
    expect(await cardsOf(eddie, 'must')).toEqual(['1'])
    expect(await importances(team, target)).toMatchObject({ 1: 'must', 2: null })
  })

  await test.step('a card is let go under the last card of a short column, too', async () => {
    await card(eddie, '5').scrollIntoViewIfNeeded()
    const from = (await card(eddie, '5').boundingBox())!
    const must = (await column(eddie, 'must').boundingBox())!
    const last = (await card(eddie, '1').boundingBox())!
    expect(from.y).toBeGreaterThan(last.y + last.height + 40)
    await eddie.mouse.move(from.x + from.width - 14, from.y + 14)
    await eddie.mouse.down()
    await eddie.mouse.move(must.x + must.width / 2, from.y + 30, { steps: 12 })
    await eddie.mouse.up()
    await expect(column(eddie, 'must').locator('[data-scope-card="5"]')).toBeVisible()
    await expect.poll(() => importances(team, target)).toMatchObject({ 5: 'must' })
  })

  // 1 needs 4, and both are taken first; then 2 (8 days for 5) before 3 (3 days for 1)
  await decide(team, target, { 1: { effort: { size: 'M' }, value: 5 }, 2: { importance: 'should', effort: { size: 'L' }, value: 5 }, 3: { importance: 'should', effort: { days: 3 }, value: 1 }, 4: { importance: 'could', effort: { size: 'S' } }, 5: { importance: 'could', value: 5 } })
  const { requirements } = await readBoard(team, target)
  const [one, , , four] = requirements
  await clientOf(team).call('specs.scope.set', { params: params(team, target), body: { documentId: one!.documentId, anchor: '1', title: one!.title, addNeeds: [{ documentId: four!.documentId, anchor: '4', title: four!.title }] } })

  await test.step('what others said shows by itself, and the days draw the line', async () => {
    await expect(card(eddie, '1').locator('[data-scope-needs]')).toHaveText(en('specs.scope.card.needs', { list: 'Requirement 4' }))
    await openPlan(eddie)
    await eddie.locator('[data-scope-capacity]').fill('nine')
    await eddie.locator('[data-scope-plan-save]').click()
    await expect(eddie.locator('[data-scope-plan]')).toContainText(en('specs.scope.form.notDays'))
    await expect(eddie.locator('[data-scope-capacity]')).toBeFocused()
    await eddie.locator('[data-scope-capacity]').fill('9')
    await eddie.locator('[data-scope-until]').fill('2027-03-31')
    await eddie.keyboard.press('Enter')
    // 1 day and 3 days are in; 8 more are not, and 3 of the 5 left would be
    await expect(eddie.locator('[data-scope-cut]')).toHaveAttribute('data-scope-cut', '2/4')
    await expect(eddie.locator('[data-scope-planned]')).toHaveAttribute('data-scope-planned', '15')
    await expect(eddie.locator('[data-scope-over]')).toHaveAttribute('data-scope-over', '6')
    await expect(card(eddie, '2').locator('[data-scope-state="out"]')).toBeVisible()
    await expect(card(eddie, '3').locator('[data-scope-state="also"]')).toBeVisible()
    await expect(column(eddie, 'should').locator('[data-scope-line]')).toBeVisible()
    await expect(column(eddie, 'must').locator('[data-scope-line]')).toHaveCount(0)
    // nobody knows what 5 takes: it stands apart and is not counted
    await expect(eddie.locator('[data-scope-without]')).toHaveAttribute('data-scope-without', '1')
    await expect(column(eddie, 'could').locator('[data-scope-part="apart"] [data-scope-card="5"]')).toBeVisible()
    await expectNoSeriousViolations(eddie)
  })

  await test.step('the cut says what it does, does it, and is taken back', async () => {
    await expect(eddie.locator('[data-scope-moves] li')).toHaveCount(2)
    await eddie.locator('[data-scope-take-also]').check()
    await expect(eddie.locator('[data-scope-moves] li')).toHaveText([en('specs.scope.cut.move', { name: 'Requirement 2', from: en('specs.scope.column.should'), to: en('specs.scope.column.notNow') })])
    await eddie.locator('[data-scope-take]').dblclick()
    await expect(column(eddie, 'not_now').locator('[data-scope-card="2"]')).toBeVisible()
    await expect(eddie.locator('[data-scope-take]')).toHaveCount(0)
    expect(await importances(team, target)).toEqual({ 1: 'must', 2: 'not_now', 3: 'should', 4: 'could', 5: 'could' })
    await eddie.locator('[data-scope-undo]').click()
    await expect(column(eddie, 'should').locator('[data-scope-card="2"]')).toBeVisible()
    await expect(eddie.locator('[data-scope-undo]')).toHaveCount(0)
    expect(await importances(team, target)).toEqual({ 1: 'must', 2: 'should', 3: 'should', 4: 'could', 5: 'could' })
  })
})

test('with the keyboard alone: from the page to a card, into another column, and everything that is said about it', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie, consoleGuard } = team.people[EDDIE]!
  // a move that does not get through
  consoleGuard.allow(/net::ERR_FAILED/)
  const target = await till(team, 'KEY', { [EDDIE]: 'editor' })
  await openBoard(eddie, team, target)
  const { keyboard } = eddie
  /** Tab until `what` has the focus. */
  const tabTo = async (what: Locator, most = 60) => {
    for (let i = 0; i < most; i++) {
      if (await what.evaluate((el) => el === document.activeElement)) return
      await keyboard.press('Tab')
    }
    throw new Error('Tab does not reach it.')
  }

  await test.step('Move to… opens on the column it is in, the arrows choose, Enter moves, and the focus stays with the card', async () => {
    await eddie.locator('[data-scope-of]').focus()
    await tabTo(card(eddie, '2').locator('[data-scope-move]'))
    await keyboard.press('Enter')
    await expect(dialog(eddie, 'scope-move').locator('[data-scope-to="unsorted"]')).toBeFocused()
    await expect(dialog(eddie, 'scope-move').locator('[data-scope-save="move"]')).toBeDisabled()
    await expectNoSeriousViolations(eddie)
    await keyboard.press('ArrowDown')
    await keyboard.press('ArrowDown')
    await expect(dialog(eddie, 'scope-move').locator('[data-scope-to="should"]')).toBeChecked()
    await keyboard.press('Enter')
    await expect(column(eddie, 'should').locator('[data-scope-card="2"]')).toBeFocused()
    await expect(said(eddie)).toHaveText(en('specs.scope.said.moved', { name: 'Requirement 2', column: en('specs.scope.column.should') }))
    await expect.poll(() => importances(team, target)).toMatchObject({ 2: 'should' })
  })

  await test.step('Escape leaves everything as it is', async () => {
    await tabTo(card(eddie, '2').locator('[data-scope-move]'))
    await keyboard.press('Enter')
    await keyboard.press('ArrowUp')
    await keyboard.press('Escape')
    await expect(dialog(eddie, 'scope-move')).toHaveCount(0)
    await expect(column(eddie, 'should').locator('[data-scope-card="2"]')).toBeVisible()
    await expect.poll(() => eddie.evaluate(() => document.activeElement?.closest('[data-scope-card]')?.getAttribute('data-scope-card'))).toBe('2')
  })

  await test.step('a move that does not get through: the card goes back, says why, and keeps the focus', async () => {
    await eddie.route('**/scope/requirements', (route) => route.abort())
    await tabTo(card(eddie, '2').locator('[data-scope-move]'))
    await keyboard.press('Enter')
    await keyboard.press('ArrowUp')
    await keyboard.press('Enter')
    await expect(eddie.locator('[data-scope-board] [role="alert"]')).toBeVisible()
    await expect(column(eddie, 'should').locator('[data-scope-card="2"]')).toBeFocused()
    await eddie.unroute('**/scope/requirements')
  })

  await test.step('Change: value, effort, who said so and what it needs', async () => {
    await tabTo(card(eddie, '2').locator('[data-scope-change]'))
    await keyboard.press('Enter')
    await expect(field(eddie, 'importance')).toBeFocused()
    await keyboard.press('Tab')
    await pickWithArrow(field(eddie, 'value'), 'ArrowDown')
    await expect(field(eddie, 'value')).toHaveValue('1')
    await keyboard.press('Tab')
    for (let i = 0; i < 4; i++) await pickWithArrow(field(eddie, 'effort'), 'ArrowDown')
    await expect(field(eddie, 'effort')).toHaveValue('days')
    await keyboard.press('Tab')
    await keyboard.type('0')
    await keyboard.press('Enter')
    await expect(dialog(eddie, 'scope-change')).toContainText(en('specs.scope.form.tooFew'))
    await expect(field(eddie, 'days')).toBeFocused()
    await keyboard.press('Control+A')
    await keyboard.type('2.5')
    await keyboard.press('Tab')
    await keyboard.type('Einkauf, Workshop im März')
    await keyboard.press('Tab')
    await keyboard.type('receipt')
    await expect(dialog(eddie, 'scope-change').getByText('Requirement 4: Print a receipt')).toBeVisible()
    await tabTo(dialog(eddie, 'scope-change').getByRole('button', { name: /Requirement 4: Print a receipt/ }))
    await keyboard.press('Enter')
    await expect(dialog(eddie, 'scope-change').locator('[data-scope-form-needs]')).toHaveAttribute('data-scope-form-needs', '1')
    await expectNoSeriousViolations(eddie)
    await tabTo(dialog(eddie, 'scope-change').locator('[data-scope-save="change"]'))
    await keyboard.press('Enter')
    await expect(card(eddie, '2')).toBeFocused()
    await expect(card(eddie, '2').locator('[data-scope-facts]')).toHaveText(`${en('specs.scope.value', { value: 1 })} · ${en('specs.scope.days_other', { days: '2.5' })}`)
    await expect(card(eddie, '2').locator('[data-scope-said-by]')).toContainText('Einkauf, Workshop im März')
    await expect(card(eddie, '2').locator('[data-scope-needs]')).toContainText('Requirement 4')
  })

  await test.step('at 320 px the page itself does not scroll sideways, and the columns do', async () => {
    await eddie.setViewportSize({ width: 320, height: 640 })
    await expectNoOverflow(eddie)
    await card(eddie, '2').locator('[data-scope-change]').click()
    await expect(field(eddie, 'saidBy')).toBeVisible()
    await expectNoOverflow(eddie)
    await expectNoSeriousViolations(eddie)
  })
})

test('two people sort at once: both changes stand, and the second to change the same thing is told', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  const { page: eddie } = team.people[EDDIE]!
  const { page: mia, consoleGuard } = team.people[MIA]!
  consoleGuard.allow(/status of 409/)
  const target = await till(team, 'TWO', { [EDDIE]: 'editor', [MIA]: 'editor' })
  await openBoard(eddie, team, target)
  await openBoard(mia, team, target)
  const moveTo = async (page: Page, id: string, to: string) => {
    await card(page, id).locator('[data-scope-move]').click()
    await dialog(page, 'scope-move').locator(`[data-scope-to="${to}"]`).check()
    await dialog(page, 'scope-move').locator('[data-scope-save="move"]').click()
  }

  await test.step('each sorts another card at the same moment, and both see both', async () => {
    await Promise.all([moveTo(eddie, '1', 'must'), moveTo(mia, '2', 'could')])
    for (const page of [eddie, mia]) {
      await expect(column(page, 'must').locator('[data-scope-card="1"]')).toBeVisible()
      await expect(column(page, 'could').locator('[data-scope-card="2"]')).toBeVisible()
    }
  })

  await test.step('one estimates while the other sorts the same requirement: nobody is stopped', async () => {
    await card(mia, '3').locator('[data-scope-change]').click()
    await field(mia, 'effort').selectOption('L')
    await moveTo(eddie, '3', 'should')
    await expect(column(mia, 'should').locator('[data-scope-card="3"]')).toBeVisible()
    await dialog(mia, 'scope-change').locator('[data-scope-save="change"]').click()
    await expect(dialog(mia, 'scope-change')).toHaveCount(0)
    await expect.poll(async () => (await readBoard(team, target)).requirements.find((r) => r.anchor === '3')).toMatchObject({ importance: 'should', effort: { size: 'L' } })
  })

  await test.step('both sort the same requirement: the second is told, keeps the rest of their changes, and decides', async () => {
    await card(mia, '4').locator('[data-scope-change]').click()
    await field(mia, 'importance').selectOption('could')
    await field(mia, 'value').selectOption('4')
    await moveTo(eddie, '4', 'must')
    await expect(column(mia, 'must').locator('[data-scope-card="4"]')).toBeVisible()
    await dialog(mia, 'scope-change').locator('[data-scope-save="change"]').click()
    await expect(dialog(mia, 'scope-change')).toContainText(en('specs.scope.errors.stale'))
    // what the other chose is said beside the field; the form keeps what this person wants
    await expect(dialog(mia, 'scope-change')).toContainText(en('specs.scope.form.theirs', { words: en('specs.scope.column.must') }))
    await expect(field(mia, 'importance')).toHaveValue('could')
    await expectNoSeriousViolations(mia)
    await expect(field(mia, 'value')).toHaveValue('4')
    expect(await importances(team, target)).toMatchObject({ 4: 'must' })
    await dialog(mia, 'scope-change').locator('[data-scope-save="change"]').click()
    await expect(dialog(mia, 'scope-change')).toHaveCount(0)
    await expect(card(eddie, '4').locator('[data-scope-facts]')).toHaveText(en('specs.scope.value', { value: 4 }))
    expect(await importances(team, target)).toEqual({ 1: 'must', 2: 'could', 3: 'should', 4: 'could', 5: null })
  })
})

test('"not now" stays in the document with a mark, and nobody plans work for it', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await till(team, 'NOT', { [EDDIE]: 'editor' }, true)
  await decide(team, target, { 1: { importance: 'must', effort: { size: 'M' } }, 2: { importance: 'not_now' } })
  const mark = (words: string) => eddie.locator('[data-scope-mark]').filter({ hasText: words })

  await test.step('the marks after the headings, which follow what is decided and open the board', async () => {
    await openDocument(eddie, team, target, 'requirements')
    await expect(mark(`${en('specs.scope.column.must')} · M`)).toBeVisible({ timeout: 30_000 })
    await expect(mark(en('specs.scope.column.notNow'))).toBeVisible()
    await decide(team, target, { 3: { importance: 'could' } })
    await expect(mark(en('specs.scope.column.could'))).toBeVisible()
    await expectNoSeriousViolations(eddie)
    await mark(en('specs.scope.column.notNow')).click()
    await expect(eddie.locator(`[data-scope-board="spec:${target.spec.id}"]`)).toBeVisible()
    await eddie.goBack()
    await expect(mark(en('specs.scope.column.notNow'))).toBeVisible({ timeout: 30_000 })
  })

  await test.step('Create work items leaves its line out, and says so', async () => {
    await openDocument(eddie, team, target, 'tasks')
    // on the new screens it is part of what is connected with the document
    await showTab(eddie, 'connections')
    const bar = eddie.locator('[data-create-work-items]')
    await expect(bar.locator('[data-new-task-lines]')).toHaveAttribute('data-new-task-lines', '2', { timeout: 30_000 })
    await expect(bar.locator('[data-task-lines-not-now]')).toHaveAttribute('data-task-lines-not-now', '1')
    await bar.locator('[data-create-work-items-button]').click()
    await expect.poll(async () => (await clientOf(team).call('specs.workItems.list', { params: params(team, target), query: {} })).items.map((i) => i.title).sort()).toEqual(['Cards', 'Points'])
    // wanted again: the next press makes it
    await decide(team, target, { 2: { importance: 'should' } })
    await expect(bar.locator('[data-new-task-lines]')).toHaveAttribute('data-new-task-lines', '1')
    await bar.locator('[data-create-work-items-button]').click()
    await expect.poll(async () => (await clientOf(team).call('specs.workItems.list', { params: params(team, target), query: {} })).items.length).toBe(3)
    await expect(bar.locator('[data-new-task-lines], [data-task-lines-not-now]')).toHaveCount(0)
  })

  await test.step('the board says what is still open for one that is left out', async () => {
    await decide(team, target, { 2: { importance: 'not_now' } })
    await openBoard(eddie, team, target)
    await expect(card(eddie, '2').locator('[data-scope-open-items]')).toHaveText(en('specs.scope.card.openItems_one', { count: 1 }))
    // the title leads to its place in the text
    await card(eddie, '2').locator('[data-scope-link]').click()
    await expect(eddie).toHaveURL(/\/requirements\?place=2$/)
  })
})

test('a release has a board of its own, records what was decided, and says later what is decided otherwise', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const page = team.owner.page
  const target = await till(team, 'REL', {})
  await decide(team, target, { 1: { importance: 'must', effort: { size: 'M' }, saidBy: 'Sales' }, 2: { importance: 'should' } })
  const client = clientOf(team)
  const { release } = await client.call('specs.releases.create', { params: params(team, target), body: { name: 'March', kind: 'release', date: '2027-03-31' } })

  await test.step('the first board is the planned release, with its date', async () => {
    await openBoard(page, team, target)
    await expect(page.locator(`[data-scope-board="release:${release.id}"]`)).toBeVisible()
    await expect(page.locator('[data-scope-date]')).toHaveAttribute('data-scope-date', '2027-03-31')
    await expect(page.locator('[data-scope-until]')).toHaveCount(0)
    await page.locator('[data-scope-of]').selectOption(`spec:${target.spec.id}`)
    await expect(page.locator(`[data-scope-board="spec:${target.spec.id}"]`)).toBeVisible()
    await page.goBack()
    await expect(page.locator(`[data-scope-board="release:${release.id}"]`)).toBeVisible()
  })

  await test.step('the frozen release shows what was decided, and the comparison what is another decision now', async () => {
    await client.call('specs.releases.freeze', { params: { orgId: team.orgId, releaseId: release.id }, body: { version: release.version } })
    await decide(team, target, { 1: { importance: 'could' } })
    const base = `${specsPaths.project(team.orgSlug, target.project.key)}/releases/${release.id}`
    await openShown(page, team, `${base}?view=scope`, page.locator('[data-release-scope]'))
    await expect(page.locator('[data-release-scope-column="must"] [data-release-scope-requirement="1"]')).toContainText('Sales')
    await expectNoSeriousViolations(page)
    await openShown(page, team, `${base}/compare`, page.locator('[data-compare-scope-of="1"]'))
    await expect(page.locator('[data-compare-scope-of="1"]')).toContainText(en('specs.scope.column.could'))
    // its board is closed now
    await openShown(page, team, scopePath(team, target), page.locator(`[data-scope-board="spec:${target.spec.id}"]`))
    // an old link to it leads to what was decided
    team.owner.consoleGuard.allow(new RegExp(`/scope\\?releaseId=${release.id}$`))
    await openShown(page, team, `${scopePath(team, target)}?release=${release.id}`, page.locator('[data-scope-frozen-link]'))
    await page.locator('[data-scope-frozen-link]').click()
    await expect(page.locator('[data-release-scope]')).toBeVisible()
  })
})

test('who may do what, the settings, and the switch', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'editor' }, { email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const target = await till(team, 'WHO', { [ADAM]: 'admin', [EDDIE]: 'editor', [MIA]: 'commenter', [VIC]: 'viewer' })
  await decide(team, target, { 1: { importance: 'must', effort: { size: 'M' } }, 2: { importance: 'should', effort: { size: 'S' } } })
  const writes = '[data-scope-move], [data-scope-change], [data-scope-capacity], [data-scope-plan-save], [data-scope-take]'

  await test.step('a Commenter and a Viewer look; an Editor sorts; an Admin also changes the settings', async () => {
    for (const email of [MIA, VIC]) {
      const { page } = team.people[email]!
      await openBoard(page, team, target)
      await expect(card(page, '1')).toBeVisible()
      await expect(page.locator(writes)).toHaveCount(0)
      await expect(page.locator('[data-scope-settings]')).toHaveCount(0)
      await expect(page.locator('[data-scope]')).toContainText(en('specs.scope.hintRead'))
    }
    const eddie = team.people[EDDIE]!.page
    await openBoard(eddie, team, target)
    await expect(card(eddie, '1').locator('[data-scope-move]')).toBeVisible()
    await expect(eddie.locator('[data-scope-settings]')).toHaveCount(0)
    const adam = team.people[ADAM]!.page
    await openBoard(adam, team, target)
    await pressTool(adam, '[data-scope-settings]')
    await dialog(adam, 'scope-settings').locator('[data-scope-setting="M"]').fill('0.5')
    await dialog(adam, 'scope-settings').locator('[data-scope-save="settings"]').click()
    await expect(dialog(adam, 'scope-settings')).toContainText(en('specs.scope.settings.lessThanS'))
    await dialog(adam, 'scope-settings').locator('[data-scope-setting="M"]').fill('4')
    await dialog(adam, 'scope-settings').locator('[data-scope-setting="share"]').fill('90')
    await dialog(adam, 'scope-settings').locator('[data-scope-save="settings"]').click()
    await expect(dialog(adam, 'scope-settings')).toHaveCount(0)
    // everybody's board counts M as four days now
    await expect(eddie.locator('[data-scope-planned]')).toHaveAttribute('data-scope-planned', '5')
    await expect(eddie.locator('[data-scope-must]')).toHaveCount(0)
  })

  await test.step('somebody of another organisation finds nothing', async () => {
    const context = await browser.newContext()
    try {
      const stranger = await context.newPage()
      await signInAs(stranger, 'owner@globex.test')
      await stranger.goto(scopePath(team, target))
      await expect(stranger.locator('[data-scope-board]')).toHaveCount(0)
      await expect(stranger.locator('body')).not.toContainText('Pay by card')
    } finally {
      await context.close()
    }
  })

  await test.step('switched off: no tab, and the address says that it is off', async () => {
    const eddie = team.people[EDDIE]!.page
    await setFlag('specs.scope', '--deny-org', team.orgSlug)
    try {
      await expect(async () => {
        await eddie.reload()
        await expect(eddie.locator('[data-scope-board]')).toContainText(en('specs.scope.off'), { timeout: 5_000 })
      }).toPass({ timeout: 90_000 })
      await expect(eddie.locator(writes)).toHaveCount(0)
      await expect(eddie.getByRole('link', { name: en('specs.scope.title'), exact: true })).toHaveCount(0)
    } finally {
      await setFlag('specs.scope', '--allow-org', team.orgSlug)
    }
  })
})
