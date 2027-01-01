/**
 * IMP-4 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): who calls the API of a
 * contract, on its view **Callers**, and what a change of it breaks. Every service, route and caller is made up.
 *
 * - An Editor imports a log: a file with a column of user names is refused with the column's name; the days are read, what an
 *   import would do is said first; a route that nobody called for 13 months stands there with the days of the log. A caller by
 *   hand, by keyboard; a Viewer reads; 320 px, axe; the switch.
 * - The next spec takes a field away: the change names whom it touches, the policy keeps the design from being approved until
 *   the change has a plan, and the approval keeps the plan. An optional field more is no breaking change.
 *
 * The last one runs the project's agent for real (runner containers, `NEXGILE_DEV_RUNNERS=provider`,
 * docs/cloud/local-stack.md) over three repositories: both callers of a route are found, one through a configured address, and
 * a field that one of them reads is reported with that one. How a file is read and who may do what is tested in platform-api
 * (`src/specs/api-callers/__tests__/`).
 */
import type { Page } from '@playwright/test'
import type { Spec, SpecContract } from '@nexgile/platform-client'
import { SERVICES } from '../../../../packages/shared/src/codebase-index/api-calls/__tests__/services.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu, pressStep } from './support/document-actions.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'SHO'
const NAME = 'orders.openapi.yaml'

const SCHEMA = '              schema: { $ref: "#/components/schemas/Order" }'
/** The API of `shop/orders`; `fields` are those of an order besides its id. */
const api = (fields: Record<string, string>, required: string[]) => `openapi: 3.1.0
info: { title: Orders, version: 1.0.0 }
servers: [{ url: "https://api.shop.test/v2" }]
paths:
  /orders/{orderId}:
    get:
      operationId: getOrder
      parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }]
      responses:
        "200":
          description: One order
          content:
            application/json:
${SCHEMA}
    delete:
      operationId: cancelOrder
      parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }]
      responses:
        "204": { description: Cancelled }
components:
  schemas:
    Order:
      type: object
      required: [${['id', ...required].join(', ')}]
      properties:
        id: { type: string }
${Object.entries(fields).map(([name, type]) => `        ${name}: { type: ${type} }\n`).join('')}`
const NOW = api({ state: 'string', total: 'number' }, ['state', 'total'])
const WITHOUT_TOTAL = api({ state: 'string' }, ['state'])
const WITH_NOTE = api({ state: 'string', total: 'number', note: 'string' }, ['state', 'total'])

const callersView = (page: Page) => page.locator('[data-api-callers]')
const comparison = (page: Page) => page.locator('[data-contract-comparison="compared"]')
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const contractPath = (team: SpecsTeam, spec: Spec, contract: SpecContract, view: 'callers' | 'changes') => `${specsPaths.spec(team.orgSlug, KEY, spec.slug)}/contract/${contract.id}?view=${view}`
const routeRow = (page: Page, name: string) => page.locator(`[data-api-route="${name}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10)
const csv = (...rows: string[][]) => ({ name: 'calls.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.map((r) => r.join(',')).join('\n')) })

async function aProject(team: SpecsTeam) {
  const project = await createProject(team, { name: 'The shop', key: KEY, visibility: 'private' })
  for (const [email, role] of [[EDITOR, 'editor'], [VIEWER, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const spec = async (name: string, text: string) => {
    const made = await createSpec(team, project.id, { name, type: 'feature', flow: 'design-first' })
    return { spec: made, contract: await client.call('specs.contracts.create', { params: { orgId: team.orgId, specId: made.id }, body: { name: NAME, text } }) }
  }
  const approveDesign = async (specId: string) => {
    const { phases } = await client.call('specs.approvals.get', { params: { orgId: team.orgId, specId } })
    const design = phases.find((p) => p.phase === 'design')!
    await client.call('specs.phases.approve', { params: { orgId: team.orgId, specId, phase: 'design' }, body: { revision: design.revision!, contracts: (design.contracts ?? []).map((c) => ({ documentId: c.documentId, revision: c.revision })) } })
  }
  return { project, spec, approveDesign }
}

test('IMP-4: a log with user names is refused by the column; one without says who calls each route, and which nobody called for 13 months; a caller by hand, a Viewer, 320 px, the switch', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { spec, contract } = await (await aProject(team)).spec('Orders', NOW)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const url = contractPath(team, spec, contract, 'callers')

  // before anybody looked: a Viewer reads that, and has nothing to press
  await openShown(viewer, team, url, callersView(viewer))
  await expect(callersView(viewer)).toHaveAttribute('data-api-callers', 'empty')
  await expect(callersView(viewer).getByRole('button')).toHaveCount(0)

  await openShown(editor, team, url.replace('?view=callers', ''), editor.locator('[data-contract-view="callers"]'))
  await editor.locator('[data-contract-view="callers"]').press('Enter')
  await expect(callersView(editor)).toHaveAttribute('data-api-callers', 'empty')
  await expectNoSeriousViolations(editor, { include: '[data-api-callers]' })

  // criterion: a column of user names, by its name, and nothing is kept
  await editor.locator('[data-api-log-import]').click()
  const log = dialog(editor, 'import-api-log')
  const head = ['Route', 'Application', 'Requests', 'Last call']
  await log.locator('[data-api-log-file]').setInputFiles(csv([...head, 'user_name'], ['GET /v2/orders/8157', 'Warehouse sync', '12', day(3), 'jdoe']))
  await expect(log.locator('[data-api-log-personal="user_name"]')).toContainText(en('specs.apiCallers.import.personal.person', { column: 'user_name' }))
  await expect(log.locator('[data-api-log-submit]')).toBeDisabled()
  await expect(log).not.toContainText('jdoe')
  await expectNoSeriousViolations(editor)

  // the same file without it: what an import would do, and what is missing for one
  await log.locator('[data-api-log-file]').setInputFiles(csv(head, ['GET /v2/orders/8157', 'Warehouse sync', '1204', day(3)], ['GET /v2/orders/99', 'Partner <b>portal</b>', '7', day(40)], ['GET /v2/baskets/1', 'Warehouse sync', '3', day(3)]))
  await expect(log.locator('[data-api-log-preview="current"]')).toContainText(en('specs.apiCallers.import.matched_other', { matched: '2', rows: '3' }))
  await expect(log.locator('[data-api-log-unmatched="GET /v2/baskets/{…}"]')).toBeVisible()
  await expect(log.locator('[data-api-log-column="caller"]')).toHaveValue('Application')
  await expect(log.locator('[data-api-log-to]')).toHaveValue(day(3))
  await log.locator('[data-api-log-submit]').click()
  await expect(log.locator('[data-api-log-name]')).toBeFocused()
  await expect(log).toContainText(en('specs.apiCallers.import.nameMissing'))
  await log.locator('[data-api-log-name]').fill('Gateway')
  await log.locator('[data-api-log-from]').fill(day(410))
  await log.locator('[data-api-log-to]').fill(day(1))
  await expect(log.locator('[data-api-log-preview="current"]')).toBeVisible()
  await expectNoSeriousViolations(editor)
  await log.locator('[data-api-log-submit]').click()
  await expect(log).toContainText(en('specs.apiCallers.import.doneTitle'))
  await editor.keyboard.press('Enter')
  await expect(log).toHaveCount(0)

  // the callers by route, and the one that nobody called, with the days of the log (criterion)
  const get = routeRow(editor, 'GET /orders/{orderId}')
  await expect(get).toHaveAttribute('data-outside', '2')
  const cancel = routeRow(editor, 'DELETE /orders/{orderId}')
  await expect(cancel).toHaveAttribute('data-quiet', '13')
  await expect(cancel).toContainText('Not called for 13 months (logs of ')
  await get.locator('[data-api-route-open]').press('Enter')
  await expect(get.locator('[data-api-outside="Partner <b>portal</b>"]')).toContainText('7 calls')
  await editor.locator('[data-api-callers-filter]').selectOption('quiet')
  await expect(editor.locator('[data-api-route]')).toHaveCount(1)
  await editor.locator('[data-api-callers-filter]').selectOption('all')
  await editor.locator('[data-api-callers-find]').fill('delete')
  await expect(editor.locator('[data-api-route]')).toHaveCount(1)
  await reloadShown(editor, team, editor.locator('[data-api-route]').first())
  await expect(editor.locator('[data-api-callers-find]')).toHaveValue('delete')
  await expect(editor.locator('[data-api-route]')).toHaveCount(1)
  await editor.locator('[data-api-callers-find]').fill('')
  // what was unfolded before the reload still is
  await expect(get.locator('[data-api-route-open]')).toHaveAttribute('aria-expanded', 'true')

  // whom to tell: the contact of a caller of the log, by keyboard
  await get.locator('[data-api-outside="Warehouse sync"] [data-api-outside-add-contact]').press('Enter')
  const hand = dialog(editor, 'api-caller')
  await expect(hand.locator('[data-api-caller-name]')).toHaveValue('Warehouse sync')
  await hand.locator('[data-api-caller-save]').press('Enter')
  await expect(hand).toContainText(en('specs.apiCallers.byHand.contactMissing'))
  await editor.keyboard.type('warehouse@shop.test')
  await editor.keyboard.press('Enter')
  await expect(hand).toHaveCount(0)
  await expect(get.locator('[data-api-route-tell]')).toContainText('warehouse@shop.test')

  // a caller that no log knows; the same name twice is refused at its field
  await editor.locator('[data-api-caller-add]').click()
  await hand.locator('[data-api-caller-name]').fill('WAREHOUSE SYNC')
  await hand.locator('[data-api-caller-contact]').fill('nobody@shop.test')
  team.people[EDITOR]!.consoleGuard.allow(/409/)
  await hand.locator('[data-api-caller-save]').click()
  await expect(hand).toContainText(en('specs.apiCallers.errors.nameTaken'))
  await expect(hand.locator('[data-api-caller-name]')).toBeFocused()
  await hand.locator('[data-api-caller-name]').fill('Night export')
  await hand.locator('[data-api-caller-route="DELETE /orders/{orderId}"]').check()
  await expectNoSeriousViolations(editor)
  await hand.locator('[data-api-caller-save]').dblclick()
  await expect(hand).toHaveCount(0)
  await expect(cancel).toHaveAttribute('data-outside', '1')
  await expect(editor.locator('[data-api-caller="Night export"]')).toHaveCount(1)

  // somebody else changes it while the dialog is open: what they wrote is shown, and goes only after a second Save
  const night = editor.locator('[data-api-caller="Night export"]')
  await night.locator('[data-api-caller-change]').click()
  const owner = clientOf(team)
  const documentId = contract.id
  const stored = (await owner.call('specs.apiCallers.get', { params: { orgId: team.orgId, documentId } })).byHand.find((c) => c.name === 'Night export')!
  await owner.call('specs.apiCallers.change', { params: { orgId: team.orgId, documentId, callerId: stored.id }, body: { name: stored.name, contact: '#nights', routes: stored.routes } })
  await hand.locator('[data-api-caller-contact]').fill('#mine')
  await hand.locator('[data-api-caller-save]').click()
  await expect(hand.locator('[data-api-meanwhile="changed"]')).toContainText('#nights')
  await expect(hand.locator('[data-api-meanwhile]')).toBeFocused()
  await expectNoSeriousViolations(editor)
  await expect(night).toContainText('#nights')
  await hand.locator('[data-api-caller-save]').click()
  await expect(hand).toHaveCount(0)
  await expect(night).toContainText('#mine')

  await editor.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(editor, { include: '[data-api-callers]' })
  await editor.screenshot({ path: test.info().outputPath('api-callers-320.png') })
  await editor.setViewportSize({ width: 1280, height: 900 })

  // a Viewer reads all of it
  await reloadShown(viewer, team, routeRow(viewer, 'GET /orders/{orderId}'))
  await expect(callersView(viewer)).toContainText('Night export')
  await expect(viewer.locator('[data-api-log-import], [data-api-callers-look], [data-api-caller-add], [data-api-caller-remove], [data-api-log-remove], [data-api-outside-add-contact]')).toHaveCount(0)
  await expect(viewer.locator('b', { hasText: 'portal' })).toHaveCount(0)

  // the log is taken out again
  await editor.locator('[data-api-log-remove]').click()
  await dialog(editor, 'remove-api-log').getByRole('button', { name: en('specs.apiCallers.logs.remove') }).click()
  await expect(editor.locator('[data-api-callers-logs="0"]')).toBeVisible()
  await expect(get).toHaveAttribute('data-outside', '0')

  try {
    await setFlag('specs.api_callers', '--deny-org', team.orgSlug)
    await reloadShown(editor, team, editor.locator('[data-contract-view="read"]'))
    await expect(editor.locator('[data-contract-view="callers"]')).toHaveCount(0)
    await expect(callersView(editor)).toHaveCount(0)
  } finally {
    await setFlag('specs.api_callers', '--remove-deny-org', team.orgSlug)
  }
})

test('IMP-4: the next spec takes a field away: the change names whom it touches, and the design waits for a plan, which the approval keeps', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { spec: make, approveDesign } = await aProject(team)
  const { orgId } = team
  const first = await make('Orders', NOW)
  await approveDesign(first.spec.id)
  const next = await make('Orders without a total', WITHOUT_TOTAL)
  const more = await make('Orders with a note', WITH_NOTE)
  // the caller was written down for the API, in another spec
  await clientOf(team).call('specs.apiCallers.add', { params: { orgId, documentId: first.contract.id }, body: { name: 'Partner portal', contact: 'partners@shop.test', routes: ['GET /orders/{orderId}'] } })
  const { page } = team.owner

  // criterion: an optional field more breaks nobody
  await openShown(page, team, contractPath(team, more.spec, more.contract, 'changes'), comparison(page))
  await expect(comparison(page)).toHaveAttribute('data-contract-breaking', '0')
  await expect(page.locator('[data-api-plan]')).toHaveCount(0)

  await openShown(page, team, contractPath(team, next.spec, next.contract, 'changes'), comparison(page))
  await expect(page.locator('[data-contract-base]')).toHaveValue('last')
  await expect(comparison(page)).toHaveAttribute('data-contract-breaking', '1')
  await expect(page.locator('[data-api-touched="0/0/1"]')).toContainText('Partner portal')
  await expect(page.locator('[data-api-plan="missing"]')).toBeVisible()
  await expectNoSeriousViolations(page)

  // the policy: no approval without a plan
  await (await inDocumentMenu(page, '[data-approval-policy-open]')).click()
  const policy = dialog(page, 'approval-policy')
  await policy.locator('[data-policy-block="breaking-change-plans"]').check()
  await policy.locator('[data-approval-policy-save]').click()
  await expect(policy).toHaveCount(0)
  const design = page.locator('[data-workflow-phase="design"]')
  const approve = dialog(page, 'approve-phase')
  await pressStep(page, 'design', 'approve')
  await expect(approve.locator(`[data-approve-api="${NAME}"]`)).toHaveAttribute('data-plan', 'missing')
  await expect(approve.locator('[data-approve-apis-blocks]')).toBeVisible()
  await expectNoSeriousViolations(page)
  team.owner.consoleGuard.allow(/409/)
  await approve.locator('[data-approve-confirm]').click()
  await expect(approve.getByText(en('specs.apiCallers.policy.missing_one', { names: NAME }))).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(approve).toHaveCount(0)

  // the plan: whom the change touches is proposed
  await page.locator('[data-api-plan-edit]').click()
  const plan = dialog(page, 'api-plan')
  await expect(plan.locator('[data-api-plan-told]')).toHaveValue('partners@shop.test')
  await plan.locator('[data-api-plan-save]').click()
  await expect(plan.locator('[data-api-plan-version]')).toBeFocused()
  await plan.locator('[data-api-plan-version]').fill('3.0')
  // over in every time zone
  await plan.locator('[data-api-plan-due]').fill(day(2))
  await plan.locator('[data-api-plan-save]').click()
  await expect(plan).toContainText(en('specs.apiCallers.plan.duePast'))
  await plan.locator('[data-api-plan-due]').fill(day(-60))
  await expectNoSeriousViolations(page)
  await plan.locator('[data-api-plan-save]').click()
  await expect(plan).toHaveCount(0)
  await expect(page.locator('[data-api-plan="ready"]')).toContainText('3.0')

  // somebody else writes it while the dialog is open: theirs is shown, and stays when the person cancels
  await page.locator('[data-api-plan-edit]').click()
  await clientOf(team).call('specs.apiCallers.setPlan', { params: { orgId, documentId: next.contract.id }, body: { version: '4.0 of a colleague', due: day(-90), told: ['partners@shop.test'], changeIds: [] } })
  await plan.locator('[data-api-plan-version]').fill('3.1')
  await plan.locator('[data-api-plan-save]').click()
  await expect(plan.locator('[data-api-meanwhile="changed"]')).toContainText('4.0 of a colleague')
  await expectNoSeriousViolations(page)
  await plan.getByRole('button', { name: en('specs.project.cancel') }).click()
  await expect(page.locator('[data-api-plan]')).toContainText('4.0 of a colleague')
  await page.locator('[data-api-plan-edit]').click()
  await plan.locator('[data-api-plan-version]').fill('3.1')
  await plan.locator('[data-api-plan-save]').click()
  await expect(plan).toHaveCount(0)
  await expect(page.locator('[data-api-plan="ready"]')).toContainText('3.1')

  // on the Impact tab too
  await openShown(page, team, `${specsPaths.spec(team.orgSlug, KEY, next.spec.slug)}/impact`, page.locator(`[data-spec-api="${NAME}"]`))
  await expect(page.locator(`[data-spec-api="${NAME}"]`)).toHaveAttribute('data-plan', 'ready')
  await expect(page.locator('[data-spec-api-touched="0/0/1"]')).toBeVisible()
  await expectNoSeriousViolations(page, { include: '[data-spec-apis]' })
  await page.locator('[data-spec-api-link]').click()
  await expect(comparison(page)).toBeVisible()

  await pressStep(page, 'design', 'approve')
  await expect(approve.locator(`[data-approve-api="${NAME}"]`)).toHaveAttribute('data-plan', 'ready')
  await expect(approve.locator('[data-approve-apis-blocks]')).toHaveCount(0)
  await approve.locator('[data-approve-confirm]').click()
  await expect(approve).toHaveCount(0)
  await openPanel(page, 'approvals')
  await expect(page.locator('[data-history-plan]')).toContainText('partners@shop.test')
})

test.describe("with the agent's machine", () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('IMP-4: in three services both callers of a route are found, one through a configured address; a removed field is reported with the one that reads it', async ({ browser, specsTeam, fakeGithub }) => {
    test.setTimeout(900_000)
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    const { orgId } = team
    const { project, spec: make, approveDesign } = await aProject(team)
    // three repositories of the fake host get the files of the services
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['hello-world', 'shop-demo', 'billing-demo'] })
    for (const [i, files] of Object.values(SERVICES).entries()) {
      const repository = repositories[i]!
      await fakeGithub.pushCommit(repository.fullName, { ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`service/${path}`, text])), ...(i === 2 ? { CODEOWNERS: '/service/ @shop/billing\n' } : {}) }, 'A service of the shop')
      await clientOf(team).call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repository.id } })
    }
    const [, web, invoicing] = repositories.map((r) => r.fullName) as [string, string, string]
    const first = await make('Orders', NOW)
    await approveDesign(first.spec.id)
    const next = await make('Orders without a total', WITHOUT_TOTAL)
    const { page } = team.people[EDITOR]!
    try {
      await openShown(page, team, contractPath(team, next.spec, next.contract, 'callers'), callersView(page))
      await page.locator('[data-api-callers-look="first"]').click()
      await expect(page.locator('[data-api-callers-look="wake"]')).toBeVisible({ timeout: 60_000 })
      await page.locator('[data-api-callers-look="wake"]').click()
      // queued, or waiting for the machine: one that starts fast is ready before the page asks again
      await expect(page.locator('[data-api-callers-looking="queued"], [data-api-callers-looking="waiting"]')).toBeVisible({ timeout: 60_000 })
      const row = routeRow(page, 'GET /orders/{orderId}')
      await expect(row).toHaveAttribute('data-inside', '2', { timeout: 600_000 })
      await row.locator('[data-api-route-open]').click()
      await expect(row.locator(`[data-api-calls-of="${web}"] [data-api-call="service/src/api/orders.ts:2"]`)).toHaveAttribute('data-how', 'address')
      const gateway = row.locator(`[data-api-calls-of="${invoicing}"] [data-api-call="service/src/main/java/shop/invoicing/OrdersGateway.java:15"]`)
      await expect(gateway).toHaveAttribute('data-how', 'configured')
      await expect(gateway.locator('[data-api-call-through="services.orders.url"]')).toBeVisible()
      await expectNoSeriousViolations(page, { include: '[data-api-callers]' })
      await page.screenshot({ path: test.info().outputPath('api-callers-real.png'), fullPage: true })

      // criterion: the field that one caller reads, with that caller
      await page.locator('[data-contract-view="changes"]').click()
      await expect(comparison(page)).toHaveAttribute('data-contract-breaking', '1')
      await expect(page.locator('[data-api-touched="1/0/0"], [data-api-touched="1/1/0"]')).toBeVisible()
      await expect(page.locator('[data-api-touched-call="service/src/main/java/shop/invoicing/OrdersGateway.java:15"]')).toHaveAttribute('data-touched', 'yes')
      await expect(page.locator('[data-api-touched-call][data-touched="yes"]')).toHaveCount(1)
      await page.screenshot({ path: test.info().outputPath('api-changes-real.png'), fullPage: true })
    } finally {
      const { items } = await clientOf(team).call('workspaces.list', { params: { orgId }, query: { kind: 'specs_agent' } })
      for (const ws of items) await clientOf(team).call('workspaces.delete', { params: { orgId, workspaceId: ws.id }, body: { confirmName: ws.name } }).catch(() => undefined)
    }
  })
})
