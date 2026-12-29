/**
 * SCP-2's contract on the local stack (a fresh organisation per test, SPC-16's `specsTeam`), with the made-up contract of 40
 * clauses:
 *
 * - A clause says what is handed over and by when; the numbers above the list show the clauses behind them; it is on its
 *   owner's home while it is due, and gone from there once the customer accepted it, with a day and a proof.
 * - What stands outside the contract until a person says why it is done: a mark for several at once, taken back with one
 *   press, a change request named with it, and nothing to press for a Viewer or while the switch is off.
 * - A contract for named people: somebody else sees that a requirement has a source, and nothing of the list; who made it
 *   hands it on and is out; who manages the project opens it to everybody again.
 * - The keyboard alone, 320 px, and axe.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { DEMAND_LIMITS, type Demand, type DemandList } from '@nexgile/platform-client'
import { contractMarkdown } from '../../../platform-api/src/specs/demands/__tests__/contract-file.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, openDocument, seedDocument, SPEC_NAME, type EditorSpec } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createSpec, expect, guardOf, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { homeSays, waitsAtHome, wayFromHome } from './support/waits.ts'
import { pressTool } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const CLAUSES = 40
const FILE = 'Contract with Exampleville.md'

const CRITERION = 'WHEN a person opens the orders THE SYSTEM SHALL list them, the newest first.'
const requirements = ['# Requirements Document', '', '## Introduction', '', 'Orders of the town.', '', '### Requirement 1: Orders', '', '**User Story:** As a clerk, I want to see the orders, so that I can answer questions.', '', '#### Acceptance Criteria', '', `1. ${CRITERION}`, ''].join('\n')

const day = (from: number): string => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10)
const demandsPath = (team: SpecsTeam, key: string, query = '') => `${specsPaths.project(team.orgSlug, key)}/demands${query}`
const listPage = (page: Page) => page.locator('[data-demand-list-page]')
const rows = (page: Page) => page.locator('[data-demand-rows] > [data-demand]')
const row = (page: Page, number: string) => page.locator(`[data-demand-rows] > [data-demand-number="${number}"]`)
const dialog = (page: Page, name = 'demand') => page.locator(`[data-settings-dialog="${name}"]`)
const clauseField = (page: Page, name: string) => dialog(page).locator(`[data-clause-field="${name}"]`)
const delivery = (page: Page, name: string) => page.locator(`[data-delivery-count="${name}"]`)
const outside = (page: Page) => page.locator('[data-outside-rows] > [data-outside]')
const outsideRow = (page: Page, title: string) => outside(page).filter({ hasText: title })
const outsideSaid = (page: Page) => page.locator('[data-outside-said] [role="status"]')
const cutOff = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** The contract in the project's knowledge, Ready (uploaded as the page does it). */
async function upload(team: SpecsTeam, projectId: string): Promise<string> {
  const client = clientOf(team)
  const bytes = Buffer.from(contractMarkdown(), 'utf8')
  const body = { files: [{ name: FILE, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const to = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(to.url, { method: 'PUT', headers: to.headers, body: bytes })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: to.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: to.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return to.fileId
}

/** Reads a list by the rules and accepts every clause they find. */
async function readList(team: SpecsTeam, projectId: string, listId: string): Promise<Demand[]> {
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId, listId }
  for (;;) if ((await client.call('specs.demandSections.read', { params, body: { sectionIds: null, take: 'places' } })).left === 0) break
  const waiting = (await client.call('specs.demands.list', { params, query: { view: 'waiting', limit: DEMAND_LIMITS.page } })).items
  await client.call('specs.demands.decide', { params, body: { decision: 'accept', demandIds: waiting.map((d) => d.id) } })
  return (await client.call('specs.demands.list', { params, query: { limit: DEMAND_LIMITS.page } })).items
}

interface Contract {
  target: EditorSpec
  list: DemandList
  clauses: Demand[]
}
/** A project with a spec, its requirements, and the contract's list. */
async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<Contract> {
  const target = await editorSpec(team, roles, 'CON')
  await seedDocument(team, target.documents.requirements!, requirements)
  const fileId = await upload(team, target.project.id)
  const list = await clientOf(team).call('specs.demandLists.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { name: 'Contract', kind: 'contract', fileIds: [fileId] } }, { idempotencyKey: randomUUID() })
  return { target, list, clauses: await readList(team, target.project.id, list.id) }
}
const clauseOf = (at: Pick<Contract, 'clauses'>, number: string): Demand => at.clauses.find((c) => c.number === number)!
const answer = (team: SpecsTeam, at: Contract, number: string) => ({ orgId: team.orgId, projectId: at.target.project.id, listId: at.list.id, demandId: clauseOf(at, number).id })
const openList = (page: Page, team: SpecsTeam, at: Contract, query = '') => openShown(page, team, demandsPath(team, 'CON', `?list=${at.list.id}${query}`), listPage(page))

/** Presses Tab until the focus is on `selector` (at most `times`). */
async function tabTo(page: Page, selector: string, times = 60): Promise<void> {
  for (let i = 0; i < times; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) === true, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab does not reach ${selector}`)
}

test('a clause: what is handed over and by when, on the home of its owner while it is due, and accepted with a proof', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await setUp(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!.page
  await openList(page, team, at)
  await expect(rows(page)).toHaveCount(at.clauses.length)
  expect(at.clauses.length).toBeGreaterThan(CLAUSES / 2)
  // nobody named a deliverable yet: there is nothing to count
  await expect(page.locator('[data-delivery-counts]')).toHaveCount(0)

  await row(page, '2.10').locator('[data-demand-open]').click()
  await expect(dialog(page).locator('[data-demand-clause="not_started"]')).toContainText(en('specs.demands.delivery.noWork'))
  await clauseField(page, 'deliverable').fill('Order pages <b>日本語</b> 🏛️')
  await clauseField(page, 'acceptance').fill('Signed by the project lead')
  await clauseField(page, 'penalty').selectOption('yes')
  await dialog(page).locator('[data-demand-field="due"]').fill(day(14))
  await dialog(page).locator('[data-demand-field="owner"]').selectOption(userIdOf(team, EDITOR))
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="demand"]' })
  await dialog(page).locator('[data-demand-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, '2.10').locator('[data-clause-deliverable]')).toHaveText('Order pages <b>日本語</b> 🏛️')
  await expect(row(page, '2.10').locator('[data-clause-penalty]')).toBeVisible()
  await expect(delivery(page, 'named').locator('[data-count]')).toHaveText('1')

  // each number shows the clauses behind it, and the address keeps it
  await delivery(page, 'not_started').click()
  await expect(rows(page)).toHaveCount(1)
  await expect(page).toHaveURL(/delivery=not_started/)
  await reloadShown(page, team, listPage(page))
  await expect(rows(page)).toHaveCount(1)
  await expect(delivery(page, 'not_started')).toHaveAttribute('aria-pressed', 'true')
  await delivery(page, 'done').click()
  await expect(page.locator('[data-demand-rows-none]')).toHaveText(en('specs.demands.rows.noMatch'))
  await delivery(page, 'done').click()
  await expect(rows(page)).toHaveCount(at.clauses.length)

  // the requirement that answers it has a work item in progress
  const client = clientOf(team)
  await client.call('specs.demandLinks.create', { params: answer(team, at, '2.10'), body: { documentId: at.target.documents.requirements!, anchor: '1.1' } })
  await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: at.target.project.id }, body: { title: 'List the orders', specId: at.target.spec.id, status: 'in_progress', requirementIds: ['1.1'] } })
  await expect(row(page, '2.10').locator('[data-clause-delivery="in_work"]')).toBeVisible({ timeout: 15_000 })

  // its owner is told on the project's home, 14 days before
  const home = waitsAtHome(editor, 'contract_clause')
  await openShown(editor, team, specsPaths.project(team.orgSlug, 'CON'), home)
  await expect(home).toHaveCount(1)
  await expect(home).toContainText(`${en('specs.demands.delivery.inWork')} · Contract`)
  await wayFromHome(editor, 'contract_clause').click()
  await expect(dialog(editor).locator('[data-clause-work="1"]')).toHaveText(en('specs.demands.delivery.work_one', { count: 1, done: 0 }))

  // accepted: a day needs a proof, and no day is still to come
  await clauseField(editor, 'acceptedOn').fill(day(0))
  await dialog(editor).locator('[data-demand-save]').click()
  await expect(clauseField(editor, 'proof')).toBeFocused()
  await expect(dialog(editor).getByText(en('specs.demands.clause.proofMissing'))).toBeVisible()
  await clauseField(editor, 'proof').fill('Record of the acceptance, 12')
  await clauseField(editor, 'acceptedOn').fill(day(3))
  guardOf(team, editor)!.allow(/400 \(Bad Request\)/)
  await dialog(editor).locator('[data-demand-save]').click()
  await expect(dialog(editor).getByText(en('specs.demands.errors.acceptedLater'))).toBeVisible()
  await clauseField(editor, 'acceptedOn').fill(day(0))
  await dialog(editor).locator('[data-demand-save]').click()
  await expect(dialog(editor)).toHaveCount(0)
  await expect(row(page, '2.10').locator('[data-clause-delivery="accepted"]')).toBeVisible({ timeout: 15_000 })
  await expect(delivery(page, 'accepted').locator('[data-count]')).toHaveText('1')
  await row(page, '2.10').locator('[data-demand-open]').click()
  await expect(dialog(page).locator('[data-clause-accepted]')).toContainText('Record of the acceptance, 12')
  await page.keyboard.press('Escape')
  await openShown(editor, team, specsPaths.project(team.orgSlug, 'CON'), homeSays(editor))
  await expect(home).toHaveCount(0)
})

test('outside the contract: marked for several at once, taken back, with its change request; a Viewer and the switch off only read', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [VIEWER]: 'viewer' }, 'CON')
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: target.project.id }
  await openShown(page, team, demandsPath(team, 'CON'), page.locator('[data-demands-empty]'))
  await page.locator('[data-demands-page="outside"]').click()
  await expect(page.locator('[data-outside-no-contract]')).toBeVisible()

  await seedDocument(team, target.documents.requirements!, requirements)
  const list = await client.call('specs.demandLists.create', { params: at, body: { name: 'Contract', kind: 'contract', fileIds: [await upload(team, target.project.id)] } }, { idempotencyKey: randomUUID() })
  const clauses = await readList(team, target.project.id, list.id)
  // the spec of the project answers a clause; the others do not
  await client.call('specs.demandLinks.create', { params: { ...at, listId: list.id, demandId: clauses.find((c) => c.number === '2.10')!.id }, body: { documentId: target.documents.requirements!, anchor: '1.1' } })
  const extra = await createSpec(team, target.project.id, { name: 'Snow on the home page', type: 'feature' })
  await createSpec(team, target.project.id, { name: 'Faster search', type: 'feature' })
  await client.call('specs.workItems.create', { params: at, body: { title: 'Let it snow', specId: extra.id, status: 'ready' } })
  await client.call('specs.workItems.create', { params: at, body: { title: 'Order new screens', status: 'ready' } })
  await client.call('specs.changeRequests.create', { params: at, body: { title: 'Search in one second' } }, { idempotencyKey: randomUUID() })

  await openShown(page, team, demandsPath(team, 'CON', '?outside=open'), outside(page).first())
  await expect(outsideRow(page, 'Snow on the home page')).toContainText(en('specs.demands.outside.openItems_one', { count: 1 }))
  await expect(outsideRow(page, SPEC_NAME)).toHaveCount(0)
  const open = await outside(page).count()
  await page.locator('[data-outside-type-filter]').selectOption('spec')
  await expect(outside(page)).toHaveCount(2)
  await page.locator('[data-outside-tick-all]').check()
  await page.locator('[data-outside-mark-apply]').click()
  await expect(page.getByText(en('specs.demands.outside.choose'))).toBeVisible()
  await page.locator('[data-outside-mark-choice]').selectOption('goodwill')
  await page.locator('[data-outside-mark-apply]').click()
  await expect(outsideSaid(page)).toHaveText(en('specs.demands.outside.marked_other', { count: 2 }))
  await expect(page.locator('[data-outside-none]')).toHaveText(en('specs.demands.outside.none.type'))
  await page.locator('[data-outside-undo]').click()
  await expect(outsideSaid(page)).toHaveText(en('specs.demands.outside.undone_other', { count: 2 }))
  await expect(outside(page)).toHaveCount(2)

  await outsideRow(page, 'Faster search').locator('[data-outside-tick]').check()
  await page.locator('[data-outside-mark-choice]').selectOption('change_request')
  await expect(page.locator('[data-outside-request-choice="1"]')).toBeVisible()
  await page.locator('[data-outside-request-choice]').selectOption('1')
  await page.locator('[data-outside-mark-apply]').click()
  await expect(outside(page)).toHaveCount(1)
  await page.locator('[data-outside-view="change_request"]').click()
  await expect(outsideRow(page, 'Faster search').locator('[data-outside-request="1"]')).toHaveText('CR-1 Search in one second')
  await expect(outsideRow(page, 'Faster search').locator('[data-outside-mark="change_request"]')).toContainText(en('specs.demands.outside.markedBy', { name: 'Olivia Owner', when: '' }).replace(/, $/, ''))

  // a reload shows the same; the mark is taken away
  await reloadShown(page, team, outside(page).first())
  await page.locator('[data-outside-tick-all]').check()
  await page.locator('[data-outside-mark-clear]').click()
  await expect(outsideSaid(page)).toHaveText(en('specs.demands.outside.cleared_one', { count: 1 }))
  await page.locator('[data-outside-view="open"]').click()
  await page.locator('[data-outside-type-filter]').selectOption('')
  await expect(outside(page)).toHaveCount(open)

  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, demandsPath(team, 'CON', '?outside=open'), outside(viewer).first())
  await expect(outside(viewer)).toHaveCount(open)
  await expect(viewer.locator('[data-outside-tick], [data-outside-tick-all]')).toHaveCount(0)
  // somebody marks while the page is open: it follows
  await client.call('specs.contractScope.mark', { params: at, body: { items: [{ type: 'spec', id: extra.id }], mark: 'internal' } })
  await expect(outside(viewer)).toHaveCount(open - 1, { timeout: 15_000 })
  await expect(viewer.locator('[data-outside-view="internal"] [data-count]')).toHaveText('1')

  await setFlag('specs.contract_scope', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => (await client.call('specs.contractScope.list', { params: at, query: {} })).enabled, { timeout: 30_000 }).toBe(false)
    await openShown(page, team, demandsPath(team, 'CON', '?outside=internal'), outside(page).first())
    await expect(page.locator('[data-outside-page]')).toContainText(en('specs.demands.outside.turnedOff'))
    await expect(page.locator('[data-outside-tick], [data-outside-tick-all]')).toHaveCount(0)
    await openShown(page, team, demandsPath(team, 'CON', `?list=${list.id}&demand=${clauses[0]!.id}`), dialog(page).locator('[data-demand-clause]'))
    await expect(clauseField(page, 'deliverable')).toHaveCount(0)
    await expect(page.locator('[data-demand-list-people]')).toHaveCount(0)
  } finally {
    await setFlag('specs.contract_scope', '--allow-org', team.orgSlug)
  }
})

test('a contract for named people: others see only that a requirement has a source; who made it hands it on', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' }, 'CON')
  await seedDocument(team, target.documents.requirements!, requirements)
  await upload(team, target.project.id)
  const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]

  await openShown(page, team, demandsPath(team, 'CON'), page.locator('[data-demand-list-new]'))
  await page.locator('[data-demand-list-new]').click()
  const make = dialog(page, 'new-demand-list')
  await make.getByRole('button', { name: FILE }).click()
  await make.locator('[data-demand-list-kind]').selectOption('contract')
  await make.locator('[data-list-people-choice="named"]').check()
  await make.locator('[data-person-input]').fill('eddie')
  // the names are read once the field is there
  await expect(make.locator('[data-person-option]')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(make.locator('[data-list-person]')).toHaveCount(2)
  await expect(make).toBeVisible()
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="new-demand-list"]' })
  await make.locator('[data-demand-list-make]').click()
  await expect(page.locator('[data-list-people-names="2"]')).toContainText('Eddie Editor')
  await expect(page.locator('[data-list-limited]')).toBeVisible()
  const listId = new URL(page.url()).searchParams.get('list')!
  const clauses = await readList(team, target.project.id, listId)
  const clause = clauses.find((c) => c.number === '2.10')!
  await clientOf(team).call('specs.demandLinks.create', { params: { orgId: team.orgId, projectId: target.project.id, listId, demandId: clause.id }, body: { documentId: target.documents.requirements!, anchor: '1.1' } })

  // Eddie opens it; Victor has no list, no file, and at the requirement only that there is a source
  await openShown(editor, team, demandsPath(team, 'CON', `?list=${listId}&demand=${clause.id}`), dialog(editor).locator('[data-demand-clause]'))
  await openShown(viewer, team, demandsPath(team, 'CON'), viewer.locator('[data-demands-empty]'))
  await expect(viewer.locator('[data-limited-list]')).toHaveCount(0)
  await openShown(viewer, team, demandsPath(team, 'CON', `?list=${listId}`), viewer.locator('[data-demand-list-gone]'))
  await openDocument(viewer, team, target, 'requirements')
  const mark = viewer.locator('[data-spec-editor-content] [data-demand-mark="1.1"]')
  await expect(mark).toHaveAttribute('aria-label', en('specs.demands.document.markLimited', { place: 'Criterion 1.1' }))
  await mark.click()
  const panel = viewer.locator('[data-demands-panel="0"]')
  await expect(panel.locator('[data-demand-group="1.1"]')).toBeFocused()
  await expect(panel).toContainText(en('specs.demands.document.limited.contract'))
  await expect(viewer.locator('body')).not.toContainText(clause.text.slice(0, 40))
  await expectNoSeriousViolations(viewer, { include: '[data-demands-panel]' })

  // who made it takes themself off: they still see that it is there, and nothing of it
  await openShown(page, team, demandsPath(team, 'CON', `?list=${listId}`), listPage(page))
  await pressTool(page, '[data-demand-list-people]')
  const people = dialog(page, 'demand-list-people')
  await people.getByRole('button', { name: en('specs.demands.files.removeOf', { name: 'Olivia Owner' }) }).click()
  await expect(people.locator('[data-list-people-leaves]')).toBeVisible()
  await people.locator('[data-list-people-save]').click()
  await expect(page.locator(`[data-limited-list="${listId}"]`)).toContainText('Eddie Editor')
  await expect(page.locator('[data-demand-list]')).toHaveCount(0)
  await openShown(page, team, demandsPath(team, 'CON', `?list=${listId}`), page.locator('[data-demand-list-gone]'))

  // as the project's Owner they can open it to everybody again
  await openShown(page, team, demandsPath(team, 'CON'), page.locator('[data-limited-list-people]'))
  await page.locator('[data-limited-list-people]').click()
  await people.locator('[data-list-people-choice="everybody"]').check()
  await expect(people.locator('[data-list-people-opens]')).toBeVisible()
  await people.locator('[data-list-people-save]').click()
  await expect(page.locator(`[data-demand-list="${listId}"]`)).toBeVisible()
  await expect(page.locator('[data-limited-lists]')).toHaveCount(0)
  await openShown(viewer, team, demandsPath(team, 'CON', `?list=${listId}`), listPage(viewer))
  await expect(rows(viewer)).toHaveCount(clauses.length)
})

test('the pages of a contract at 320 px, by keyboard alone and without a serious finding of axe', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const at = await setUp(team, {})
  await clientOf(team).call('specs.demands.update', { params: answer(team, at, '2.10'), body: { revision: clauseOf(at, '2.10').revision, deliverable: 'x'.repeat(DEMAND_LIMITS.deliverableChars), dueOn: day(-1), hasPenalty: true } })
  await page.setViewportSize({ width: 320, height: 640 })
  await openList(page, team, at)
  await expect(row(page, '2.10').locator('[data-clause-overdue]')).toBeVisible()
  expect(await cutOff(page)).toBe(0)
  await expectNoSeriousViolations(page, { include: '[data-demands]' })
  await row(page, '2.10').locator('[data-demand-open]').click()
  await expect(clauseField(page, 'proof')).toBeVisible()
  expect(await cutOff(page)).toBe(0)
  await page.keyboard.press('Escape')
  await pressTool(page, '[data-demand-list-people]')
  await dialog(page, 'demand-list-people').locator('[data-list-people-choice="named"]').check()
  await expect(dialog(page, 'demand-list-people').locator('[data-list-person]')).toHaveCount(1)
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="demand-list-people"]' })
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'demand-list-people')).toHaveCount(0)

  await openShown(page, team, demandsPath(team, 'CON', '?outside=open'), outside(page).first())
  await expectNoSeriousViolations(page, { include: '[data-demands]' })
  await page.locator('[data-demands-page="outside"]').focus()
  await tabTo(page, '[data-outside-tick]')
  await page.keyboard.press('Space')
  expect(await cutOff(page)).toBe(0)
  for (let i = 0; i < 20; i++) {
    if (await page.evaluate(() => document.activeElement?.matches('[data-bulk-open]') === true)) break
    await page.keyboard.press('Shift+Tab')
  }
  // on a phone the bar is one line until then
  await page.keyboard.press('Enter')
  await tabTo(page, '[data-outside-mark-choice]')
  await page.keyboard.type('Internal')
  await tabTo(page, '[data-outside-mark-apply]')
  await page.keyboard.press('Enter')
  await expect(outsideSaid(page)).toHaveText(en('specs.demands.outside.marked_one', { count: 1 }))
  await expect(page.locator('[data-outside-said]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-outside-undo]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(outsideSaid(page)).toHaveText(en('specs.demands.outside.undone_one', { count: 1 }))
})
