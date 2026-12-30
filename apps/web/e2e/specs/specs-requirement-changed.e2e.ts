/**
 * QAL-1 (#1865): a requirement is agreed, somebody builds it, and then the customer wants 14 days instead of 30.
 *
 * - Whoever opens the agreed text again sees in the dialog who builds what it says; whoever approves the new one, who began with other words.
 * - Whoever builds it hears of it once the new text is approved, by a notice and a line on the home, and not while somebody still writes.
 *   The item says what its requirement said before and what it says now; the lists have a mark, the requirements an alert.
 * - "It still fits" takes all of that away, and the history says who said so. It holds for the words that were read: when they are others by
 *   then, the item shows these and nothing is taken away. The old words take it back too.
 * - Whoever may only read has the words and no button; at 390 pixels nothing is cut, and the keyboard alone does it.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { anItem, EDDIE, shop, TEAM, VICTOR, type Shop } from './support/connections-shop.ts'
import { pressStep } from './support/document-actions.ts'
import { editorArea, seedDocument, selectText } from './support/spec-editor.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const soon = { timeout: 20_000 }
const THIRTY = 'WHEN a buyer asks within 30 days THE SYSTEM SHALL accept the return.'
const requirements = (lines: readonly string[]) => `# Requirements: Returns

## Introduction

A buyer sends something back.

## Requirements

### Requirement 1: Ask for a return

**User Story:** As a buyer, I want to send something back, so that I only pay for what I keep.

#### Acceptance Criteria

${lines.map((line, i) => `${i + 1}. ${line}`).join('\n')}
`
const LINES = ['WHEN a buyer opens an order THE SYSTEM SHALL offer a return.', THIRTY, 'WHEN the parcel is lost THE SYSTEM SHALL ask the carrier.']

const changed = (page: Page) => page.locator('[data-item-changed]')
const fits = (page: Page) => page.locator('[data-item-still-fits]')
const marks = (page: Page) => page.locator('[data-attention="reworded"]')
const dialog = (page: Page, name: 'reopen-phase' | 'approve-phase') => page.locator(`[data-settings-dialog="${name}"]`)

interface Work { key: string; id: string }
interface Begun { s: Shop; org: { orgId: string }; spec: string; project: string; approve(): Promise<void>; update(key: string, body: Record<string, unknown>): Promise<unknown> }

/** The returns with their requirements, agreed to unless `isOpen`. */
async function returns(team: SpecsTeam, key: string, { isOpen = false } = {}): Promise<Begun> {
  const s = await shop(team, key)
  await seedDocument(team, s.requirements, requirements(LINES))
  const client = clientOf(team)
  const org = { orgId: team.orgId }
  const at = { ...org, specId: s.target.spec.id }
  const approve = async () => {
    const { phases } = await client.call('specs.approvals.get', { params: at })
    await client.call('specs.phases.approve', { params: { ...at, phase: 'requirements' }, body: { revision: phases.find((p) => p.phase === 'requirements')!.revision! } })
  }
  if (!isOpen) await approve()
  return {
    s, org, approve,
    spec: specsPaths.spec(team.orgSlug, key, s.target.spec.slug, 'requirements'),
    project: specsPaths.project(team.orgSlug, key),
    update: async (item, body) => client.call('specs.workItems.update', { params: { ...org, key: item }, body: { version: (await client.call('specs.workItems.get', { params: { ...org, key: item } })).version, ...body } as never }),
  }
}
/** The text, once it takes what is typed: it can be read a moment earlier. */
const openText = async (page: Page, team: SpecsTeam, spec: string) => {
  await openShown(page, team, spec, editorArea(page))
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible(soon)
}
const reword = async (page: Page, from: string, to: string) => {
  await selectText(page, from)
  await page.keyboard.type(to)
}
/** The words of the item, before and now, as the page has them. */
const said = (page: Page) => page.locator('[data-item-changed-line]').evaluateAll((all) => all.map((li) => [li.getAttribute('data-item-changed-line'), li.querySelector('[data-item-then]')?.textContent?.trim(), li.querySelector('[data-item-now]')?.textContent?.trim()]))

test('from the dialog of Reopen to "It still fits": who builds it is named, hears of it once the new text is approved, reads both words, and says that it holds', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, TEAM)
  const { s, org, spec, project, update } = await returns(team, 'BGN')
  const [owner, eddie] = [team.owner.page, team.people[EDDIE]!]
  const count: Work = await anItem(s, 'Count the days', ['1.2'])
  const done: Work = await anItem(s, 'Ask the carrier', ['1.3'])
  const notBegun: Work = await anItem(s, 'Say the last day in the email', ['1.2'])
  await update(count.key, { status: 'in_progress', assigneeId: eddie.userId })
  await update(done.key, { status: 'done', assigneeId: eddie.userId })
  await update(notBegun.key, { assigneeId: eddie.userId })

  // whoever opens the agreed text again sees who works on it
  await openText(owner, team, spec)
  await pressStep(owner, 'requirements', 'reopen')
  await expect(dialog(owner, 'reopen-phase').locator('[data-begun-work="reopen"]')).toContainText(`${count.key} Count the days (Eddie Editor)`, soon)
  await expect(dialog(owner, 'reopen-phase').locator('[data-begun-work="reopen"]')).not.toContainText(done.key)
  await dialog(owner, 'reopen-phase').locator('[data-reopen-reason]').fill('The customer wants 14 days')
  await dialog(owner, 'reopen-phase').locator('[data-reopen-confirm]').click()
  await expect(dialog(owner, 'reopen-phase')).toBeHidden()
  await expect(owner.locator('[data-editor-ready="true"]')).toBeVisible(soon)

  // Eddie has the item open: the new words come without a reload, and nobody calls them to it while the text is still written
  await openShown(eddie.page, team, `${project}/items/${count.key}`, eddie.page.locator('[data-item-section="acceptance"]'))
  await expect(changed(eddie.page)).toHaveCount(0)
  // a text that was agreed opens for suggestions: these are nobody's requirement yet, and accepted they are
  await reword(owner, '30', '14')
  await expect(owner.locator('[data-dock-accept-all]')).toBeEnabled(soon)
  await expect(changed(eddie.page)).toHaveCount(0)
  await owner.locator('[data-dock-accept-all]').click()
  await expect(changed(eddie.page)).toHaveAttribute('data-item-changed', '1', { timeout: 40_000 })
  expect(await said(eddie.page)).toEqual([['1.2', THIRTY, THIRTY.replace('30', '14')]])
  await expect(changed(eddie.page)).toContainText('A requirement of this item changed after the work on it began')
  const inbox = async () => (await clientOf(team, eddie).call('me.notifications.list', { query: {} })).items.filter((n) => n.type === 'specs.work_item.reworded' && n.orgId === team.orgId)
  expect(await inbox()).toEqual([])

  // whoever approves the new text sees who began with the old one, and the alert beside it leads there
  await expect(owner.locator('[data-document-alert="page-work_behind"]')).toContainText('1 work item was begun with other words', { timeout: 40_000 })
  await pressStep(owner, 'requirements', 'approve')
  await expect(dialog(owner, 'approve-phase').locator('[data-begun-work="approve"]')).toContainText(`${count.key} Count the days (Eddie Editor)`, soon)
  await expectNoSeriousViolations(owner)
  await dialog(owner, 'approve-phase').locator('[data-approve-confirm]').click()
  await expect(dialog(owner, 'approve-phase')).toBeHidden()
  await expect.poll(async () => (await inbox()).map((n) => (n.payload as { itemKey: string }).itemKey), soon).toEqual([count.key])

  // the home has a line for it, and it opens the item
  await openShown(eddie.page, team, project, eddie.page.locator('[data-wait-kind="reworded_item"]'))
  await expect(eddie.page.locator('[data-wait-kind="reworded_item"]')).toContainText('1.2 says something else than when the work began')
  await eddie.page.locator('[data-wait-kind="reworded_item"] [data-wait-go]').click()
  await expect(changed(eddie.page)).toBeInViewport(soon)
  await expectNoSeriousViolations(eddie.page)

  // with the keyboard alone: the words go, the focus stays in the item, and the history says who said so
  await fits(eddie.page).focus()
  await eddie.page.keyboard.press('Enter')
  await expect(changed(eddie.page)).toHaveCount(0, soon)
  // it goes there once the page has drawn the answer
  await expect.poll(() => eddie.page.evaluate(() => document.activeElement?.closest('[data-item-section]')?.getAttribute('data-item-section') ?? document.activeElement?.tagName)).toBe('acceptance')
  await expect.poll(async () => (await clientOf(team).call('specs.workItems.events', { params: { ...org, key: count.key }, query: {} })).items.filter((e) => e.field === 'stillFits').map((e) => [e.actorUserId, e.new]), soon).toEqual([[eddie.userId, ['1.2']]])
  await openShown(eddie.page, team, project, eddie.page.locator('[data-project-home], main').first())
  await expect(eddie.page.locator('[data-wait-kind="reworded_item"]')).toHaveCount(0)
  await openText(owner, team, spec)
  await expect(owner.locator('[data-document-alert="page-work_behind"]')).toHaveCount(0)
})

test('the lists have a mark and a filter, a done item asks too, a reader has no button; words that changed again are read first; the old ones take it back', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, TEAM)
  const { s, spec, project, update } = await returns(team, 'BGT', { isOpen: true })
  const [owner, eddie, victor] = [team.owner.page, team.people[EDDIE]!.page, team.people[VICTOR]!.page]
  team.people[EDDIE]!.consoleGuard.allow(/status of 409/)
  const count: Work = await anItem(s, 'Count the days', ['1.2'])
  const whole: Work = await anItem(s, 'Everything about a return', ['1'])
  await update(count.key, { status: 'done' })
  await update(whole.key, { status: 'in_review' })
  await openText(owner, team, spec)
  await reword(owner, '30', '14')

  // the alert beside the requirements has both, and leads to the list of just these
  const alert = owner.locator('[data-document-alert="page-work_behind"]')
  await expect(alert).toContainText('2 work items were begun with other words', { timeout: 40_000 })
  await expect(alert).toContainText(`${whole.key} Everything about a return and ${count.key} Count the days (done)`)
  await alert.locator('[data-piece-action="main"]').click()
  await expect(owner).toHaveURL(/reworded=true/)
  await expect(marks(owner)).toHaveCount(2, soon)
  await expect(marks(owner).first()).toHaveText('Requirement changed')
  await expect(marks(owner).first()).toHaveAttribute('title', 'Requirement 1.2 changed after the work began')
  await expectNoSeriousViolations(owner)

  // whoever only reads has both words, and no button
  await openShown(victor, team, `${project}/items/${count.key}`, changed(victor))
  expect(await said(victor)).toEqual([['1.2', THIRTY, THIRTY.replace('30', '14')]])
  await expect(fits(victor)).toHaveCount(0)

  // a done item: at 390 pixels nothing is cut, and the button is large enough for a finger
  await eddie.setViewportSize({ width: 390, height: 844 })
  await openShown(eddie, team, `${project}/items/${count.key}`, changed(eddie))
  await expect(changed(eddie)).toContainText('The item was built for the old words.')
  expect(await sideways(eddie)).toEqual([])
  await expectNoSeriousViolations(eddie)
  await eddie.setViewportSize({ width: 1440, height: 900 })

  // changed again while the page stands still: what was read does not count for the new words, which are shown
  await openShown(eddie, team, `${project}/items/${whole.key}`, changed(eddie))
  const url = '**/work-items/*/still-fits'
  await eddie.route(url, async (route) => {
    await openText(owner, team, spec)
    await reword(owner, '14', '7')
    await expect.poll(async () => (await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key: whole.key } })).reworded?.lines[0]?.now, { timeout: 40_000 }).toBe(THIRTY.replace('30', '7'))
    await route.continue()
  }, { times: 1 })
  await fits(eddie).click()
  await expect(eddie.locator('[data-item-problem]')).toContainText('The requirement was changed again. Read what it says now, then decide.', { timeout: 60_000 })
  await expect(eddie.locator('[data-item-retry]')).toHaveText('Close')
  await expect.poll(() => said(eddie), soon).toEqual([['1.2', THIRTY, THIRTY.replace('30', '7')]])
  await fits(eddie).click()
  await expect(changed(eddie)).toHaveCount(0, soon)

  // the other one: the old words are back, and nothing is left to say
  await openShown(eddie, team, `${project}/items/${count.key}`, changed(eddie))
  await reword(owner, '7', '30')
  await expect(changed(eddie)).toHaveCount(0, { timeout: 40_000 })
  // and for the item that was said to fit 7 days, 30 days are news again
  await openShown(eddie, team, `${project}/items/${whole.key}`, changed(eddie))
  expect(await said(eddie)).toEqual([['1.2', THIRTY.replace('30', '7'), THIRTY]])
})

test('a criterion written between the others leaves theirs alone, and one that is taken out says so: only what rests on them asks', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, TEAM)
  const { s, org, spec, project, update } = await returns(team, 'BGU', { isOpen: true })
  const [count, lost, whole]: Work[] = [await anItem(s, 'Count the days', ['1.2']), await anItem(s, 'Ask the carrier', ['1.3']), await anItem(s, 'Everything about a return', ['1'])] as [Work, Work, Work]
  for (const item of [count, lost, whole]) await update(item!.key, { status: 'in_progress' })
  const GIFT = 'WHEN the order is a gift THE SYSTEM SHALL ask for the giver.'
  const [owner, page] = [team.owner.page, team.people[EDDIE]!.page]
  const read = async (item: Work) => ((await clientOf(team).call('specs.workItems.get', { params: { ...org, key: item.key } })).reworded?.lines ?? []).map((l) => [l.criterion, l.then, l.now])
  await openText(owner, team, spec)
  await selectText(owner, 'offer a return.')
  await owner.keyboard.press('ArrowRight')
  await owner.keyboard.press('Enter')
  await owner.keyboard.type(GIFT)
  await expect.poll(() => read(whole!), { timeout: 40_000 }).toEqual([['1.4', null, GIFT]])
  expect(await read(count!)).toEqual([])
  await openShown(page, team, `${project}/items/${whole!.key}`, changed(page))
  expect(await said(page)).toEqual([['1.4', en('specs.workItems.changedSince.notThere'), GIFT]])

  await openText(owner, team, spec)
  await selectText(owner, LINES[2]!)
  await owner.keyboard.press('Backspace')
  await owner.keyboard.press('Backspace')
  await expect.poll(() => read(lost!), { timeout: 40_000 }).toEqual([['1.3', LINES[2], null]])
  expect(await read(count!)).toEqual([])
  await openShown(page, team, `${project}/items/${lost!.key}`, changed(page))
  expect(await said(page)).toEqual([['1.3', LINES[2], en('specs.workItems.page.criterionGone')]])
})
