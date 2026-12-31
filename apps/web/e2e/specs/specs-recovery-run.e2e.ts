/**
 * RPO-7 (#978): a long recovery run in the browser, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - **The plan** (every browser the run has): by keyboard from the code coverage to a plan; what it may cost is said by the
 *   owner, and the page of the others follows without a reload; an area is renamed, moved, left out, taken back, split and
 *   put together; one that another person changed meanwhile is not changed over; a Viewer has no button; another
 *   organisation sees nothing; the switch; axe on the page and its dialogs; 320 px.
 * - **400 areas**: the page shows them a hundred at a time and filters all of them.
 * - **The run** (with runner containers): the agent works on three areas while a Viewer's page follows; the time that is left
 *   appears after the third; "Create all of this area" asks once and makes the documents, a feature before what goes under
 *   it; the report.
 *
 * The plan, the work on the areas and the order of the documents in full are tested in platform-api (`recovery-runs.integration.ts`,
 * `recovery-work.integration.ts`).
 */
import type { Locator, Page } from '@playwright/test'
import { offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { signInAs } from '../support/people.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, testBefore as test, type SpecsTeam } from './support/specs-fixtures.ts'

const EVA = 'editor@acme.test'
const MAX = 'member@acme.test'
const VIC = 'viewer@acme.test'
const KEY = 'OLD'

const files = (folder: string, count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${folder}/part${i + 1}.ts`, `export const part${i + 1} = ${i + 1}\n`]))

/** A project with its people, connected to one repository with these files. */
async function anOldSystem(team: SpecsTeam, fakeGithub: FakeGithubHelpers, code: Record<string, string>) {
  const client = clientOf(team)
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const repository = installed.repositories[0]!
  await fakeGithub.pushCommit(repository.fullName, code, 'The old system')
  const project = await createProject(team, { name: 'The old system', key: KEY, visibility: 'private' })
  for (const [who, role] of [[EVA, 'editor'], [MAX, 'editor'], [VIC, 'viewer']] as const) if (team.people[who]) await addProjectMember(team, project.id, who, role)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  return { client, project, params, repository, home: `${specsPaths.project(team.orgSlug, KEY)}/recovery` }
}

const dialog = (page: Page) => page.locator('dialog[open]')
const run = (page: Page, state?: string) => page.locator(`[data-recovery-run]${state ? `[data-recovery-run-state="${state}"]` : ''}`)
const rows = (page: Page) => page.locator('[data-recovery-area]')
const row = (page: Page, name: string) => rows(page).filter({ has: page.getByRole('heading', { name, exact: false }) })
const press = (page: Page, button: string) => page.locator(`[data-recovery-press="${button}"]`)
/** The areas in their order; the few files that the repository has of its own are with the first one ("+2"). */
const names = async (page: Page) => (await rows(page).locator('h3').allTextContents()).map((name) => name.replace(/ \+\d+$/, ''))

async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}
/** An area whose button was pressed is not shown any more: the caret is on the list, not at the start of the page. */
const onTheList = (page: Page) => expect.poll(() => page.evaluate(() => document.activeElement !== document.body && document.activeElement?.querySelector('[data-recovery-areas]') != null)).toBe(true)
/** Opens the details of an area, where what changes it is. */
async function ask(area: Locator, button: string): Promise<void> {
  const details = area.locator('[data-recovery-area-more]')
  if ((await details.getAttribute('aria-expanded')) === 'false') await details.click()
  await area.locator(`[data-recovery-area-press="${button}"]`).click({ timeout: 15_000 })
}
async function save(page: Page): Promise<void> {
  await page.locator('[data-recovery-save]').click()
  await expect(dialog(page)).toHaveCount(0)
}

test('RPO-7: a plan by keyboard, its budget, its areas changed by two people; a Viewer reads; another organisation; the switch; axe; 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EVA, orgRole: 'editor' }, { email: MAX, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { home } = await anOldSystem(team, fakeGithub, { ...files('src/billing', 25), ...files('src/orders/new', 15), ...files('src/orders/old', 10), ...files('src/ünïcode 数据', 25), ...files('tests', 5) })
  const [eva, max, vic] = [EVA, MAX, VIC].map((who) => team.people[who]!.page) as [Page, Page, Page]
  const owner = team.owner.page
  // an area that somebody else changed meanwhile, and the start without an AI connection
  for (const who of [EVA, MAX]) team.people[who]!.consoleGuard.allow(/\/recovery-runs\/[0-9a-f-]{36}\/(?:areas|start)/)

  // the way in, and nothing there yet
  await openShown(eva, team, `${specsPaths.project(team.orgSlug, KEY)}/design?view=text`, eva.locator('[data-recovery-entry] a'))
  await eva.locator('[data-recovery-entry] a').focus()
  await eva.keyboard.press('Enter')
  await expect(eva.locator('[data-recovery-none]')).toBeVisible()
  await expectNoSeriousViolations(eva, { include: 'main' })
  await openShown(vic, team, home, vic.locator('[data-recovery-none]'))
  await expect(vic.locator('[data-recovery-plan]')).toHaveCount(0)

  // a plan: a wrong number is said and gets the caret; an Editor is not asked for the money
  await eva.locator('[data-recovery-plan]').focus()
  await eva.keyboard.press('Enter')
  await expect(eva.locator('[data-recovery-files]')).toBeVisible()
  await expect(eva.locator('[data-recovery-amount]')).toHaveCount(0)
  await eva.locator('[data-recovery-files]').fill('19')
  await eva.keyboard.press('Enter')
  await expect(eva.locator('[data-recovery-files]')).toBeFocused()
  await expect(eva.locator('[data-recovery-files]')).toHaveAttribute('aria-invalid', 'true')
  await expectNoSeriousViolations(eva, { include: 'dialog[open]' })
  await fits(eva, 'the form of a plan')
  await eva.locator('[data-recovery-files]').fill('30')
  await eva.locator('[data-recovery-files]').press('Enter')
  await expect(run(eva, 'planned')).toBeVisible({ timeout: 60_000 })
  await expect(rows(eva)).toHaveCount(3)
  await expect(eva).toHaveURL(/recovery\?run=/)
  await expect(eva.locator('[data-recovery-estimate="assumed"]')).toBeVisible()
  await expect(eva.locator('[data-recovery-time-left]')).toHaveCount(0)
  // the tests are in no area, and the plan says so
  await eva.locator('[data-recovery-left-out] summary').click()
  await expect(eva.locator('[data-recovery-left-reason="tests"]')).toContainText('tests')
  // it waits for the owner
  await expect(eva.locator('[data-recovery-now]')).toHaveText(en('specs.recovery.now.waitsForBudget'))
  for (const button of ['start', 'budget']) await expect(press(eva, button)).toHaveCount(0)
  await expectNoSeriousViolations(eva, { include: 'main' })
  await fits(eva, 'the plan')

  // the owner says what it may cost; the others' pages follow without a reload
  await expect(run(vic, 'planned')).toBeVisible()
  await openShown(owner, team, home, press(owner, 'budget'))
  await press(owner, 'budget').click()
  for (const wrong of ['', '0.5', '10001', 'abc', '1.234,50']) {
    await owner.locator('[data-recovery-amount]').fill(wrong)
    await owner.locator('[data-recovery-save]').click()
    await expect(owner.locator('[data-recovery-amount]')).toHaveAttribute('aria-invalid', 'true')
  }
  await owner.locator('[data-recovery-amount]').fill('12,50')
  await save(owner)
  await expect(owner.locator('[data-recovery-spent]')).toContainText('$12.50')
  await expect(press(eva, 'start')).toBeVisible()
  await expect(vic.locator('[data-recovery-spent]')).toContainText('$12.50')

  // the areas: one is renamed and goes last
  const orders = row(eva, 'src/orders')
  await ask(orders, 'change')
  await eva.locator('[data-recovery-area-name]').fill('  ')
  await eva.locator('[data-recovery-save]').click()
  await expect(eva.locator('[data-recovery-area-name]')).toBeFocused()
  await expectNoSeriousViolations(eva, { include: 'dialog[open]' })
  await eva.locator('[data-recovery-area-name]').fill('Bestellungen 🛒 <b>')
  await eva.locator('[data-recovery-area-after]').selectOption({ index: 3 })
  await save(eva)
  await expect.poll(() => names(eva)).toEqual(['1. src/billing', '2. src/ünïcode 数据', '3. Bestellungen 🛒 <b>'])
  await expect.poll(() => names(vic)).toEqual(['1. src/billing', '2. src/ünïcode 数据', '3. Bestellungen 🛒 <b>'])

  // it is put together with another one, and split again
  const shop = row(eva, 'Bestellungen')
  await ask(shop, 'join')
  await eva.locator('[data-recovery-save]').click()
  await expect(eva.locator('[data-recovery-join]')).toBeFocused()
  await expectNoSeriousViolations(eva, { include: 'dialog[open]' })
  await eva.locator('[data-recovery-join]').selectOption({ index: 2 })
  await save(eva)
  await expect(rows(eva)).toHaveCount(2)
  await ask(shop, 'split')
  await eva.locator('[data-recovery-save]').click()
  await expect(dialog(eva)).toContainText(en('specs.recovery.split.none'))
  await eva.locator('[data-recovery-path]').last().check()
  await fits(eva, 'the form that splits an area')
  await save(eva)
  await expect.poll(() => names(eva)).toEqual(['1. src/billing', '2. Bestellungen 🛒 <b>', '3. src/ünïcode 数据'])

  // two people at once: what the other did meanwhile is not undone, and the dialog says so and goes on
  const billing = (page: Page) => row(page, 'src/billing')
  await openShown(max, team, home, billing(max))
  await ask(billing(max), 'leave_out')
  await max.locator('[data-recovery-reason]').fill('Written twice')
  await ask(billing(eva), 'change')
  await eva.locator('[data-recovery-area-name]').fill('Rechnungen')
  await save(eva)
  // also when the page behind the dialog has shown the new name already (#1121)
  await expect(dialog(max)).toContainText('Rechnungen')
  await max.locator('[data-recovery-save]').click()
  await expect(dialog(max)).toContainText(en('specs.recovery.errors.changed'))
  await save(max)
  const invoices = (page: Page) => row(page, 'Rechnungen')
  await expect(invoices(eva)).toContainText('Written twice')
  await expect(invoices(eva).locator('[data-recovery-area-state="left_out"]')).toBeVisible()

  // the filter is in the address, and its answer stays after a reload
  await eva.locator('[data-recovery-show]').selectOption('left_out')
  await expect(rows(eva)).toHaveCount(1)
  await expect(eva).toHaveURL(/show=left_out/)
  await reloadShown(eva, team, invoices(eva))
  await expect(rows(eva)).toHaveCount(1)
  await ask(invoices(eva), 'take_back')
  await expect(eva.locator('[data-recovery-areas-none]')).toBeVisible()
  await onTheList(eva)
  await eva.locator('[data-recovery-show]').selectOption('all')
  await expect(invoices(eva).locator('[data-recovery-area-state="waiting"]')).toBeVisible()

  // without an AI connection it does not start, and says what is missing
  await press(eva, 'start').click()
  await expect(dialog(eva)).toContainText('$12.50')
  await expectNoSeriousViolations(eva, { include: 'dialog[open]' })
  await eva.locator('[data-recovery-save]').click()
  await expect(dialog(eva)).toContainText(en('specs.recovery.errors.agentNotReady'))
  await eva.keyboard.press('Escape')
  await expect(press(eva, 'start')).toBeFocused()

  // a Viewer reads all of it and has nothing to press; another organisation sees nothing
  await vic.locator('[data-recovery-area-more]').first().click()
  await expect(vic.locator('[data-recovery-press], [data-recovery-area-press], [data-recovery-plan]')).toHaveCount(0)
  await expectNoSeriousViolations(vic, { include: 'main' })
  const strangers = await browser.newContext()
  const stranger = await strangers.newPage()
  await signInAs(stranger, 'owner@globex.test')
  const id = new URL(eva.url()).searchParams.get('run')
  expect((await stranger.request.get(`/api/v1/orgs/${team.orgId}/spec-projects`)).status()).toBe(404)
  await strangers.close()

  // the switch: it can be read, and nothing pressed
  await setFlag('specs.recovery_runs', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await reloadShown(eva, team, run(eva, 'planned'))
      await expect(eva.locator('[data-recovery-off]')).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 60_000 })
    await expect(eva.locator('[data-recovery-press], [data-recovery-area-press]')).toHaveCount(0)
  } finally {
    await setFlag('specs.recovery_runs', '--remove-deny-org', team.orgSlug)
  }
  await expect(press(eva, 'stop')).toBeVisible({ timeout: 90_000 })

  // the plan is given up, and another one can be made; the first stays to read
  await press(eva, 'stop').click()
  await expect(dialog(eva)).toContainText(en('specs.recovery.stop.textPlanned'))
  await save(eva)
  await expect(run(eva, 'stopped')).toBeVisible()
  await expect(eva.locator('[data-recovery-plan]')).toBeVisible()
  await eva.locator('[data-recovery-plan]').click()
  await eva.locator('[data-recovery-save]').click()
  await expect(run(eva, 'planned')).toBeVisible({ timeout: 60_000 })
  await expect(eva.locator('[data-recovery-run-link]')).toHaveCount(1)
  await eva.locator('[data-recovery-run-link]').click()
  await expect(eva.locator(`[data-recovery-run="${id}"]`)).toBeVisible()
  await eva.goBack()
  await expect(run(eva, 'planned')).toBeVisible()
})

test('RPO-7: a plan of 400 areas is shown a hundred at a time, and all of them are filtered', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EVA, orgRole: 'editor' }])
  const { client, params, home } = await anOldSystem(team, fakeGithub, Object.assign({}, ...Array.from({ length: 400 }, (_, i) => files(`src/module${String(i + 1).padStart(3, '0')}`, 20))))
  const eva = team.people[EVA]!.page
  const made = await client.call('specs.recovery.create', { params, body: { filesPerArea: 20 } })
  await openShown(eva, team, home, run(eva))
  await expect(run(eva, 'planned')).toBeVisible({ timeout: 90_000 })
  const count = (await client.call('specs.recovery.get', { params: { ...params, runId: made.id } })).areas.waiting
  expect(count).toBeGreaterThanOrEqual(400)
  await expect(eva.locator(`[data-recovery-areas="${count}"]`)).toBeVisible()
  await expect(rows(eva)).toHaveCount(100)
  await eva.locator('[data-recovery-areas-more]').click()
  await expect(rows(eva)).toHaveCount(200)

  // somebody leaves out one that is not on the page yet: the numbers follow, and the filter finds it
  const last = (await client.call('specs.recovery.areas', { params: { ...params, runId: made.id }, query: { after: count - 1 } })).items[0]!
  await client.call('specs.recovery.updateArea', { params: { ...params, runId: made.id, areaId: last.id }, body: { version: last.version, leftOut: true } })
  await expect(eva.locator('[data-recovery-show] option[value="left_out"]')).toHaveText(/\(1\)/)
  await expect(rows(eva)).toHaveCount(200)
  const before = Date.now()
  await eva.locator('[data-recovery-show]').selectOption('left_out')
  await expect(rows(eva)).toHaveCount(1)
  expect(Date.now() - before, 'the filter answers at once').toBeLessThan(2_000)
  await fits(eva, 'a plan of 400 areas')
})

test.describe('A run, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('RPO-7: the agent works on three areas while others look on; the time that is left; the documents of an area are created at once, in their order; the report', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    // each area starts in the workspace of the agent, which starts its container first
    test.setTimeout(600_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    let letGo = () => {}
    const last = new Promise<void>((resolve) => { letGo = resolve })
    const team = await specsTeam(browser, [{ email: EVA, orgRole: 'editor' }, { email: MAX, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
    const model = await scriptedModel((body) => {
      const messages = body?.messages ?? []
      const text = JSON.stringify(messages)
      if (text.includes('This answer looks for features to put together')) return { content: 'Looked.\n\n```json\n{ "merges": [{ "keep": "billing-invoices", "drop": "orders-invoices", "reason": "Both write the invoice." }] }\n```' }
      if (!text.includes('This answer works on one area of a long run')) return undefined
      const place = [...text.matchAll(/<untrusted_area .*?<\/untrusted_area>/g)].at(-1)?.[0].match(/- src\/(\w+)\//)?.[1] ?? 'none'
      const step = messages.filter((m: { role?: string; tool_calls?: unknown[] }) => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length
      if (step > 1) return { content: 'The documents of this area are proposed.' }
      const [readSkill, propose] = [offeredToolName(body, /read_skill$/), offeredToolName(body, /propose_document$/)]
      if (!readSkill || !propose) return { content: 'The tools were not offered.' }
      // a document is proposed only by who read its writing rules
      if (step === 0) return { toolCalls: ['requirements-writing-rules', 'design-writing-rules'].map((skill) => ({ name: readSkill, arguments: { project: KEY, skill } })) }
      const document = (type: string, title: string, over = {}) => ({ name: propose, arguments: { type, title, summary: `What ${place} does`, markdown: `## Overview\n\nWhat ${place} does.\n`, ...over } })
      return { toolCalls: [document('feature', `${place} orders`), document('feature', `${place} invoices`), document('system_design', `Design of ${place}`)], ...(place === 'zones' ? { holdUntil: last } : {}) }
    }, { reply: 'ok' })
    const { client, params, project, home } = await anOldSystem(team, fakeGithub, { ...files('src/billing', 25), ...files('src/orders', 25), ...files('src/stock', 25), ...files('src/zones', 25) })
    await shareConnection(team, model)
    const [eva, max, vic] = [EVA, MAX, VIC].map((who) => team.people[who]!.page) as [Page, Page, Page]
    const plan = await client.call('specs.recovery.create', { params, body: { filesPerArea: 30, budgetUsd: 50 } })
    await openShown(eva, team, home, run(eva))
    await expect(run(eva, 'planned')).toBeVisible({ timeout: 60_000 })
    await press(eva, 'start').click()
    await save(eva)
    await expect(run(eva, 'running')).toBeVisible()
    // the button that was pressed is gone, and the caret is on the run
    await expect(eva.locator('#recovery-run-title')).toBeFocused()
    await openShown(vic, team, home, run(vic, 'running'))
    await openShown(max, team, home, run(max, 'running'))

    // the pages follow; the time that is left comes with the third area
    await expect(vic.locator('[data-recovery-progress="3/4"]')).toBeVisible({ timeout: 300_000 })
    await expect(vic.locator('[data-recovery-time-left]')).toBeVisible()
    // the scripted model has no price, and the page says that instead of an estimate
    await expect(vic.locator('[data-recovery-no-price]')).toBeVisible()
    await expect(vic.locator('[data-recovery-estimate]')).toHaveCount(0)
    await expect(vic.locator('[data-recovery-press], [data-recovery-area-press], [data-recovery-area-chat]')).toHaveCount(0)
    await expectNoSeriousViolations(vic, { include: 'main' })
    await fits(vic, 'a run that works')

    // only the person the agent works for creates what it proposed
    await expect(max.locator('[data-recovery-progress="3/4"]')).toBeVisible()
    await expect(max.locator('[data-recovery-area-press="create"]')).toHaveCount(0)
    await expect(max.locator('[data-recovery-area-other]').first()).toContainText('Eddie')
    await eva.locator('[data-recovery-review]').click()
    await expect(rows(eva)).toHaveCount(3)
    const billing = row(eva, 'src/billing')
    await billing.locator('[data-recovery-area-press="create"]').focus()
    await eva.keyboard.press('Enter')
    await expect(eva.locator('[data-recovery-document]')).toHaveCount(3)
    await expect(dialog(eva).locator('input[type="checkbox"]:checked')).toHaveCount(3)
    await expectNoSeriousViolations(eva, { include: 'dialog[open]' })
    await fits(eva, 'the documents of an area')
    // the second one is created and its answer lost, and nothing gets through for a while: the page says it, goes on from there, and counts all three
    team.people[EVA]!.consoleGuard.allow(/ERR_CONNECTION_RESET/)
    let [calls, isLost] = [0, true]
    await eva.route('**/apply', async (route) => {
      calls += 1
      if (calls === 1 || !isLost) return route.continue()
      if (calls === 2) await route.fetch()
      await route.abort('connectionreset')
    })
    await eva.locator('[data-recovery-create-confirm]').click()
    await expect(eva.locator('dialog[open] [data-recovery-made]')).toHaveCount(2, { timeout: 30_000 })
    await expect(eva.locator('[data-recovery-created]')).toHaveCount(0)
    await expect(dialog(eva)).toContainText(en('specs.agent.errors.offline'))
    isLost = false
    await eva.locator('[data-recovery-create-confirm="1"]').click()
    await expect(eva.locator('[data-recovery-created="3"]')).toBeVisible()
    await expect(dialog(eva)).not.toContainText(en('specs.agent.errors.offline'))
    await eva.unroute('**/apply')
    await eva.locator('[data-recovery-create-close]').click()
    await expect(rows(eva)).toHaveCount(2)
    // the area is not in the list any more, so the caret is on the list and not at the start of the page
    await onTheList(eva)
    await expect(vic.locator('[data-recovery-documents-of^="3/"]')).toBeVisible()

    // it ends: the features that are the same, and the report
    letGo()
    await expect(run(eva, 'done')).toBeVisible({ timeout: 300_000 })
    await expect(eva.locator('[data-recovery-merge="orders-invoices"]')).toBeVisible()
    for (const fact of ['took', 'works-for', 'no-price']) await expect(eva.locator(`[data-recovery-${fact}]`)).toBeVisible()
    await expect(eva.locator('[data-recovery-press]')).toHaveCount(0)
    // the one that is the same as another is not ticked
    await row(eva, 'src/orders').locator('[data-recovery-area-press="create"]').click()
    await expect(eva.locator('[data-recovery-document="orders-invoices"] [data-recovery-same]')).toBeVisible()
    await expect(eva.locator('[data-recovery-document="orders-invoices"] input')).not.toBeChecked()
    await eva.locator('[data-recovery-create-confirm]').click()
    await expect(eva.locator('[data-recovery-created="2"]')).toBeVisible()
    await expectNoSeriousViolations(eva, { include: 'dialog[open]' })

    // what was created is in the project, and its chat opens
    const features = (await client.call('specs.features.tree', { params })).items.map((f) => f.name)
    expect(features.toSorted()).toEqual(['billing-invoices', 'billing-orders', 'orders-orders'])
    await eva.locator('[data-recovery-create-close]').click()
    await row(eva, 'src/orders').locator('[data-recovery-area-chat]').click()
    await expect(eva).toHaveURL(/\/ask\?chat=/)
    // the list does not have it: the address keeps it, for a reload and for Back
    const asked = eva.locator('[data-chat-message="person"]').first()
    await expect(asked).toBeVisible()
    await eva.reload()
    await expect(asked).toBeVisible()
    await expect(eva).toHaveURL(/\/ask\?chat=/)
    expect((await client.call('specs.recovery.get', { params: { ...params, runId: plan.id } })).startedBy?.name).toContain('Eddie')
    expect(project.key).toBe(KEY)
  })
})
