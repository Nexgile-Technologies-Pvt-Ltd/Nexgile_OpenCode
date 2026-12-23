/**
 * IMP-9 (#1032): what an upgrade of Salesforce does to a project, in the browser, on the local stack (a fresh organisation per test,
 * SPC-16's `specsTeam`; the made-up shop of `platform-inventory/__tests__/made-up-org.ts` on the fake GitHub, and the notes of two
 * made-up releases in the project's knowledge). No model runs.
 *
 * - **The whole way by keyboard**: from the features to an empty page, the repositories read, the numbers of the files, a risk changed
 *   with a reason, calls of an API version that is gone.
 * - **An upgrade**: two components that the notes touch by name and one by its version, one that may be touched with its passage in the
 *   notes, the others "not named" with the words that this is no "safe"; what a person knows, and a test run out of the test plan.
 * - **The next release** says what is new, changed and gone; the one before is closed. A colleague who only reads sees each change
 *   without a reload and has no button.
 * - axe on the pages and dialogs, 320 px, Ask the agent fills in its request, the kill switch.
 *
 * What is found is tested in shared (`platform-inventory`), rights and jobs in platform-api (`platform-upgrades.integration.ts`), what the
 * agent adds in `test/skill-harness/platform-upgrade.test.ts`.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { ORG_COMPONENTS, ORG_FILES, WINTER_NOTES } from '../../../../packages/shared/src/platform-inventory/__tests__/made-up-org.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const KEY = 'CRM'
const F = 'force-app/main/default'
const markdown = (sections: ReadonlyArray<readonly [heading: string, text: string]>) => sections.map(([heading, text]) => `${'#'.repeat(heading.split(' > ').length)} ${heading.split(' > ').at(-1)}\n\n${text}\n`).join('\n')

const dialog = (page: Page) => page.locator('dialog[open]')
const component = (page: Page, name: string) => page.locator(`[data-component="${name}"]`)
const list = (page: Page, name: string) => page.locator(`[data-upgrade-list="${name}"]`)
const total = (page: Page, n: number) => expect(page.locator(`[data-components-total="${n}"]`)).toBeVisible()
const press = async (page: Page, selector: string) => {
  await page.locator(selector).focus()
  await page.keyboard.press('Enter')
}
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}

/** A file of the project's knowledge, Ready (uploaded as the page does it). */
async function upload(team: SpecsTeam, projectId: string, name: string, text: string): Promise<string> {
  const client = clientOf(team)
  const bytes = Buffer.from(text)
  const body = { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const to = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(to.url, { method: 'PUT', headers: to.headers, body: bytes })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: to.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: to.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return to.fileId
}

/** An AI connection of the organisation, so that the drawer shows its box. Nothing is sent to it here. */
async function connectModel(team: SpecsTeam): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    // a key for no provider; nothing secret about it
    body: { slug: 'nobody', name: 'Nobody', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://model.example.test/v1', models: ['some-model'], defaultModel: 'some-model', apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'nobody' },
  })
}

test('IMP-9: a Salesforce project, what a release touches in it, what to test, and what the next release brings; who may what; axe; 320 px; the kill switch', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { orgId } = team
  const owner = clientOf(team)
  const project = await createProject(team, { name: 'The shop', key: KEY })
  await addProjectMember(team, project.id, ANA, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const at = { orgId, projectId: project.id }
  const home = `${specsPaths.project(team.orgSlug, KEY)}/upgrades`
  const [ana, vic] = [ANA, VIC].map((who) => team.people[who]!.page) as [Page, Page]
  const winter = await upload(team, project.id, 'Winter notes.md', markdown(WINTER_NOTES))
  const spring = await upload(team, project.id, 'Spring notes.md', markdown([['Spring release', 'What changes in this release.'], ['Spring release > Pages', 'The lightning-file-upload component is no longer supported and was removed.']]))
  let repository = ''

  await test.step('the way in, an empty page, and no repository', async () => {
    await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/features`, ana.getByRole('link', { name: en('specs.upgrades.link') }))
    await ana.getByRole('link', { name: en('specs.upgrades.link') }).press('Enter')
    await expect(ana).toHaveURL(new RegExp(`${home}$`))
    await expect(ana.getByText(en('specs.upgrades.inventory.emptyRead'))).toBeVisible()
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the empty page')
    await openShown(vic, team, home, vic.locator('[data-platform-upgrades="ready"]'))
    for (const button of ['[data-platform-read]', '[data-upgrade-new]']) await expect(vic.locator(button)).toHaveCount(0)
  })

  await test.step('the repositories are read: the numbers are those of the files', async () => {
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
    repository = repositories[0]!.fullName
    await fakeGithub.pushCommit(repository, ORG_FILES, 'The shop', { replace: true })
    await owner.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repositories[0]!.id } })
    await press(ana, '[data-platform-read]')
    await expect(ana.locator('[data-way-count]')).toHaveCount(5, { timeout: 60_000 })
    const count = (way: string) => ORG_COMPONENTS.filter(([, w]) => w === way).length
    for (const way of ['settings', 'flow', 'apex', 'trigger', 'page']) await expect(ana.locator(`[data-platform-way="${way}"] [data-way-count]`), way).toHaveAttribute('data-way-count', String(count(way)))
    await total(ana, ORG_COMPONENTS.length)
    await expect(ana.locator('main')).toContainText('9 components, read on')
    await expect(ana.locator('main')).toContainText('2 other files belong to no component.')
    // the colleague's page has it without a reload
    await expect(vic.locator('[data-way-count]')).toHaveCount(5)
    await expect(vic.locator('[data-way-risk]')).toHaveCount(0)
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the page with components')
  })

  await test.step('the versions of the API: a call that does not answer any more, with its line', async () => {
    const versions = ana.locator('[data-api-versions]')
    await expect(versions.locator('[data-api-kind="calls"]')).toHaveText('1 component with version 30.0: does not answer any more since Summer \'25')
    await expect(versions).toContainText('go on running when the version they were saved with is retired')
    await expect(versions.locator('[data-api-kind="saved"]')).toHaveCount(1)
    await press(ana, '[data-api-show="calls"]')
    await total(ana, 1)
    const line = component(ana, 'WarehouseSync').locator('[data-api-call="retired"] a')
    await expect(line).toHaveText(`${F}/classes/WarehouseSync.cls, line 4`)
    await expect(line).toHaveAttribute('href', /WarehouseSync\.cls#L4$/)
    await ana.locator('[data-component-filter="api"]').selectOption('')
    await ana.locator('[data-component-search]').fill('order')
    await total(ana, 5)
    await ana.locator('[data-component-search]').fill('')
    await total(ana, 9)
  })

  await test.step('a risk is changed with a reason', async () => {
    await press(ana, '[data-platform-way="flow"] [data-way-risk]')
    await expect(dialog(ana)).toBeVisible()
    await dialog(ana).locator('[data-risk-choice]').selectOption('high')
    await press(ana, '[data-risk-save]')
    await expect(dialog(ana).locator('[data-risk-reason]')).toBeFocused()
    await expect(dialog(ana)).toContainText(en('specs.upgrades.riskDialog.reasonMissing'))
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'the risk')
    await dialog(ana).locator('[data-risk-reason]').fill('Our approvals call the warehouse.')
    await press(ana, '[data-risk-save]')
    await expect(dialog(ana)).toHaveCount(0)
    for (const page of [ana, vic]) {
      await expect(page.locator('[data-platform-way="flow"] [data-platform-risk="high"]')).toBeVisible()
      await expect(page.locator('[data-platform-way="flow"] [data-risk-changed]')).toContainText('Our approvals call the warehouse.')
    }
  })

  await test.step('an upgrade: a name and notes are needed; then what they touch', async () => {
    await press(ana, '[data-upgrade-new]')
    await press(ana, '[data-upgrade-save]')
    await expect(dialog(ana).locator('[data-upgrade-name]')).toBeFocused()
    await expect(dialog(ana)).toContainText(en('specs.upgrades.dialog.nameMissing'))
    await ana.keyboard.type('Winter')
    await press(ana, '[data-upgrade-save]')
    await expect(dialog(ana).locator('[data-add-field="file"]')).toBeFocused()
    await dialog(ana).locator('[data-upgrade-planned]').fill('2027-02-12')
    await ana.locator(`[data-choice="${winter}"]`).press('Enter')
    await expect(dialog(ana).locator(`[data-demand-file="${winter}"]`)).toContainText('Winter notes.md')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'the form for an upgrade')
    await press(ana, '[data-upgrade-save]')
    await expect(ana).toHaveURL(new RegExp(`${home}/[0-9a-f-]{36}$`))
    await expect(list(ana, 'touched')).toHaveText('Touched (3)', { timeout: 60_000 })
    await expect(list(ana, 'maybe')).toHaveText('May be touched (1)')
    await expect(list(ana, 'not_named')).toHaveText('Not named (5)')
    await press(ana, '[data-upgrade-list="touched"]')
    await total(ana, 3)
    for (const name of ['OrderFeed', 'CaseTrigger']) await expect(component(ana, name).locator('[data-noted="goes"]')).toContainText('ConnectApi.ChatterFeeds.postFeedElement')
    await expect(component(ana, 'WarehouseSync').locator('[data-api-call="retired"]')).toBeVisible()
    await press(ana, '[data-upgrade-list="not_named"]')
    await total(ana, 5)
    await expect(ana.locator('[data-list-text]')).toContainText('That does not say that they go on working')
    for (const row of await ana.locator('[data-component]').all()) await expect(row.locator('[data-upgrade-verdict]')).toHaveText('Not named')
    await expect(ana.locator('main')).not.toContainText(/\bsafe\b/i)
    await press(ana, '[data-upgrade-list="all"]')
    await total(ana, 9)
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'an upgrade')
  })

  const upgradeUrl = ana.url()
  await test.step('the passage of the notes', async () => {
    await component(ana, 'orderTile').locator('[data-noted="spoken"] a').click()
    await expect(ana.locator('[data-passage-state="marked"]')).toContainText('Winter release › Pages')
    await expect(ana.locator('[data-passage-mark]').first()).toContainText('lightning-file-upload')
    await ana.goBack()
    await expect(component(ana, 'orderTile')).toBeVisible()
  })

  await test.step('what a person knows counts over what was found, for everyone', async () => {
    await openShown(vic, team, upgradeUrl, component(vic, 'orderTile'))
    for (const button of ['[data-say]', '[data-upgrade-compare]', '[data-upgrade-edit]', '[data-upgrade-delete]', '[data-upgrade-ask]']) await expect(vic.locator(button)).toHaveCount(0)
    await press(ana, '[data-component="orderTile"] [data-say]')
    await press(ana, '[data-say-save]')
    await expect(dialog(ana).locator('[data-say-verdict="touched"]')).toBeFocused()
    await expect(dialog(ana)).toContainText(en('specs.upgrades.say.verdictMissing'))
    await dialog(ana).locator('[data-say-verdict="nothing_to_do"]').check()
    await press(ana, '[data-say-save]')
    await expect(dialog(ana).locator('[data-say-reason]')).toBeFocused()
    await ana.keyboard.type('The preview is welcome.')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'what somebody knows')
    await press(ana, '[data-say-save]')
    await expect(ana.locator('[data-upgrade-done]')).toBeFocused()
    for (const page of [ana, vic]) {
      await expect(list(page, 'nothing_to_do')).toHaveText('Nothing to do (1)')
      await expect(component(page, 'orderTile').locator('[data-said="person"]')).toContainText('The preview is welcome.')
    }
  })

  await test.step('the test plan: a run with the case of a touched feature', async () => {
    const plan = ana.locator('[data-plan]')
    await press(ana, '[data-plan-open]')
    // no feature knows a component yet
    await expect(plan).toHaveCount(1)
    await expect(plan.locator('[data-plan-row="touched"]')).toHaveCount(3)
    const feature = await owner.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'orders', title: 'Orders' } })
    const lines = ORG_FILES[`${F}/classes/OrderFeed.cls`]!.split('\n')
    const n = lines.findIndex((l) => l.includes('postFeedElement')) + 1
    await seedDocument(team, feature.id, ['# Orders', '', '## Requirements', '', '- REQ-ORD-001: The system shall tell the team of an order that waits.', '- REQ-ORD-002: The system shall ask a manager for a large order.', ''].join('\n'))
    await clientOf(team, ana).call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor: 'REQ-ORD-001', target: { kind: 'code', path: `${F}/classes/OrderFeed.cls`, lineFrom: n, lineTo: n, quote: lines[n - 1]! } } }, { idempotencyKey: randomUUID() })
    await reloadShown(ana, team, ana.locator('[data-plan-open]'))
    await press(ana, '[data-plan-open]')
    await expect(ana.locator('[data-plan="rules"]')).toContainText('REQ-ORD-001')
    await expect(ana.locator('[data-plan="features"]')).toContainText('Orders')
    await expect(ana.locator('[data-plan="objects"]')).not.toContainText('OrderFeed')
    await expect(ana.locator('[data-plan-run]')).toHaveCount(0)

    // a case holds the rule by hand (IMP-2)
    const spec = await createSpec(team, project.id, { name: 'Tests of today', type: 'feature' })
    const item = await owner.call('specs.workItems.create', { params: at, body: { title: 'Tests of today' } }, { idempotencyKey: randomUUID() })
    const { testCase } = await owner.call('specs.testCases.create', { params: at, body: { title: 'The team is told', status: 'active', steps: [{ action: 'Place an order', expected: 'The team reads of it' }] } }, { idempotencyKey: randomUUID() })
    const itemId = (item as { item?: { id: string }; id?: string }).item?.id ?? (item as { id: string }).id
    await systemSql([`insert into spec_rule_holds (id, org_id, project_id, spec_id, rule_id, item_id, case_id, tests, created_at)
      select ${literal(randomUUID())}, org_id, project_id, ${literal(spec.id)}, id, ${literal(itemId)}, ${literal(testCase.id)}, '{}', now() from feature_rules where document_id = ${literal(feature.id)} and ref = 'REQ-ORD-001'`])
    await reloadShown(ana, team, ana.locator('[data-plan-open]'))
    await press(ana, '[data-plan-open]')
    await expect(ana.locator('[data-plan="cases"]')).toContainText('The team is told')
    await expect(ana.locator('[data-plan="rules"]')).toHaveCount(0)
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the test plan')
    await press(ana, '[data-plan-run]')
    await expect(dialog(ana).locator('input[type="text"], input:not([type])').first()).toHaveValue('Upgrade: Winter')
    await expect(dialog(ana).locator(`[data-run-case-tester="${testCase.key}"]`)).toBeVisible()
    await press(ana, '[data-create-run]')
    await expect(ana).toHaveURL(/\/tests\/runs\//)
    await expect(ana.locator('main')).toContainText('The team is told')
    // who only reads has the plan, and no button that makes a run
    await reloadShown(vic, team, vic.locator('[data-plan-open]'))
    await press(vic, '[data-plan-open]')
    await expect(vic.locator('[data-plan="cases"]')).toContainText('The team is told')
    await expect(vic.locator('[data-plan-run]')).toHaveCount(0)
  })

  await test.step('the next release: new, changed and gone since Winter, which is closed', async () => {
    await fakeGithub.pushCommit(
      repository,
      {
        [`${F}/classes/Returns.cls`]: 'public with sharing class Returns {}\n',
        [`${F}/classes/Returns.cls-meta.xml`]: ORG_FILES[`${F}/classes/OrderFeed.cls-meta.xml`]!,
        [`${F}/classes/FeedReader.cls`]: 'public with sharing class FeedReader {}\n',
        [`${F}/flows/Order_Approval.flow-meta.xml`]: null,
      },
      'After Winter',
    )
    await openShown(ana, team, home, ana.locator('[data-upgrade="Winter"]'))
    await expect(ana.locator('[data-upgrade="Winter"]')).toContainText('3 touched, 0 may be touched, 5 not named')
    await press(ana, '[data-upgrade-new]')
    await dialog(ana).locator('[data-upgrade-name]').fill('Spring')
    await ana.locator(`[data-choice="${spring}"]`).press('Enter')
    await press(ana, '[data-upgrade-save]')
    await expect(ana.locator('[data-since-before="Winter"]')).toContainText('1 new, 1 changed, 1 gone.', { timeout: 60_000 })
    const show = ana.locator('[data-component-filter="show"]')
    await show.selectOption('new')
    await total(ana, 1)
    await expect(component(ana, 'Returns').locator('[data-since="new"]')).toHaveText('New since Winter')
    await show.selectOption('gone')
    await expect(component(ana, 'Order_Approval')).toContainText('Gone since Winter')
    await expect(component(ana, 'Order_Approval').locator('[data-say]')).toHaveCount(0)
    await show.selectOption('')
    await expect(list(ana, 'touched')).toHaveText('Touched (2)')
    await expect(component(ana, 'orderTile').locator('[data-noted="goes"]')).toContainText('lightning-file-upload')
    // the one before stays as it was, for its reader at once
    await expect(vic.getByText(en('specs.upgrades.closed'))).toBeVisible()
    await expect(list(vic, 'touched')).toHaveText('Touched (3)')
    await openShown(ana, team, upgradeUrl, component(ana, 'orderTile'))
    await expect(ana.getByText(en('specs.upgrades.closed'))).toBeVisible()
    for (const button of ['[data-say]', '[data-upgrade-compare]', '[data-upgrade-edit]']) await expect(ana.locator(button)).toHaveCount(0)
  })

  await test.step('Ask the agent, an upgrade that is deleted, and the switch', async () => {
    await connectModel(team)
    await openShown(ana, team, home, ana.locator('[data-upgrade="Spring"]'))
    await ana.locator('[data-upgrade="Spring"] a').click()
    await press(ana, '[data-upgrade-ask]')
    await expect(ana.locator('[data-agent-drawer] [data-chat-question]')).toHaveValue(en('specs.upgrades.agentRequest', { name: 'Spring' }), { timeout: 30_000 })
    await openShown(ana, team, upgradeUrl, component(ana, 'orderTile'))
    await press(ana, '[data-upgrade-delete]')
    await expect(dialog(ana)).toContainText('Delete “Winter”?')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    team.people[VIC]!.consoleGuard.allow(/status of 404/)
    await dialog(ana).getByRole('button', { name: en('specs.upgrades.delete') }).click()
    await expect(ana).toHaveURL(new RegExp(`${home}$`))
    await expect(ana.locator('[data-upgrades="1"]')).toBeVisible()
    // whoever has it open reads that it is gone
    await expect(vic.getByText(en('specs.upgrades.errors.gone'))).toBeVisible()

    await setFlag('specs.platform_upgrades', '--deny-org', team.orgSlug)
    await expect(async () => {
      await reloadShown(ana, team, ana.locator('[data-upgrade="Spring"]'))
      await expect(ana.getByText(en('specs.upgrades.off'))).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    for (const button of ['[data-platform-read]', '[data-upgrade-new]', '[data-way-risk]']) await expect(ana.locator(button)).toHaveCount(0)
    // a way without a component stays while its risk is not as usual
    await expect(ana.locator('[data-way-count]')).toHaveCount(5)
    await expect(ana.locator('[data-platform-way="flow"] [data-way-count="0"]')).toBeVisible()
  })
})
