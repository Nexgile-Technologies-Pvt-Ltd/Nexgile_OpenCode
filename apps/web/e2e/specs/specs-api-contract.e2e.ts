/**
 * DSI-1's API contracts on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). Every service, route
 * and name is made up.
 *
 * - An Editor adds an OpenAPI 3.1 file of 100 routes from their computer: it gets a tab and a page of its own and is
 *   stored byte for byte. A mistake typed into it is listed and underlined at its line and goes away once it is mended;
 *   a reference to a web address is refused at its line, and nobody is asked for it. axe on the dialog and the page.
 * - The reading view: the routes by group, one opened by keyboard with its inputs, answers and example, a search, the
 *   way to a route's line; it follows what someone else types; 320 px without a sideways scroll. axe on it.
 * - The search finds a route, a field and a comment of a contract (SPC-14): the route opens unfolded in Read, the field's
 *   schema at its line of the source, and the same result chosen again shows it again.
 * - The Design phase is approved with its contract. Two clients' fields are then taken away: Changes lists both with
 *   their lines, the Approve dialog says "2 breaking changes", and with the policy on Approve asks for a reason for
 *   each; the history keeps the reasons. The approved file can not be edited until Design is reopened.
 * - A Viewer reads the contract and finds no control to change it; a spec without one looks as it did. The kill switch
 *   off: a contract stays readable, and none can be added.
 * - `@perf`, on the built app: the file of 100 routes opens in under 2 seconds.
 */
import type { Page, Request } from '@playwright/test'
import type { Spec, SpecContract, SpecProjectDetail } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { approvedNotice, inDocumentMenu, isInDocumentMenu, pressStep } from './support/document-actions.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, openSpec, reloadShown, searchBox, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { commentsBeside, openPanel, showTab } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'API'

/** An OpenAPI 3.1 file of `routes` routes in groups of ten, with Windows line ends where asked. */
function largeContract(routes: number, eol: '\n' | '\r\n' = '\n'): string {
  const lines = ['openapi: 3.1.0', 'info:', '  title: Orders of the shop', '  version: "1.0.0"', 'paths:']
  for (let i = 1; i <= routes; i++) {
    lines.push(`  /orders/part-${i}:`, '    get:', `      summary: Read part ${i}`, `      tags: [Group ${Math.ceil(i / 10)}]`, '      responses:', '        "200":', '          description: The part', '          content:', '            application/json:', '              schema: { $ref: "#/components/schemas/Order" }')
  }
  lines.push('components:', '  schemas:', '    Order:', '      type: object', '      required: [id]', '      properties:', '        id: { type: string }', '        total: { type: number }', '')
  return lines.join(eol)
}

const SMALL = `openapi: 3.1.0
info:
  title: Orders of the shop
  version: "1.0.0"
paths:
  /orders/{id}:
    get:
      summary: Read an order
      tags: [Orders]
      x-requirements: ["1.1"]
      parameters:
        - { name: id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: The order
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Order" }
  /health:
    get:
      summary: Does it run
      responses:
        "204": { description: It runs }
components:
  schemas:
    Order:
      type: object
      required: [id, total]
      properties:
        id: { type: string }
        total: { type: number }
        state: { type: string, enum: [open, paid] }
`
const NAME = 'orders.openapi.yaml'

const tab = (page: Page, name = NAME) => page.locator(`[data-contract-tab="${name}"]`)
const source = (page: Page) => page.locator('[data-spec-contract] pre.spec-source')
const view = (page: Page, name: 'source' | 'read' | 'changes') => page.locator(`[data-contract-view="${name}"]`)
const reading = (page: Page) => page.locator('[data-contract-reading]')
const checksPanel = (page: Page) => page.locator('[data-side-panel-body="checks"]')
const contractPath = (team: SpecsTeam, spec: Spec, contract: SpecContract, query = '') => `${specsPaths.spec(team.orgSlug, KEY, spec.slug)}/contract/${contract.id}${query}`

interface World { project: SpecProjectDetail; spec: Spec }

async function aSpec(team: SpecsTeam): Promise<World> {
  const project = await createProject(team, { name: 'The shop', key: KEY })
  for (const [email, role] of [[EDITOR, 'editor'], [VIEWER, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  return { project, spec: await createSpec(team, project.id, { name: 'Orders', type: 'feature', flow: 'design-first' }) }
}
const addContract = (team: SpecsTeam, spec: Spec, text: string, name = NAME) =>
  clientOf(team).call('specs.contracts.create', { params: { orgId: team.orgId, specId: spec.id }, body: { name, text } })

/** The contract's page once its text is there and can be typed in. */
async function openContract(page: Page, team: SpecsTeam, spec: Spec, contract: SpecContract): Promise<void> {
  await openShown(page, team, contractPath(team, spec, contract), source(page))
  await commentsBeside(page)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

test('an Editor adds a file of 100 routes; a mistake is shown at its line, and a web address is refused without asking for it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { spec } = await aSpec(team)
  const page = team.people[EDITOR]!.page
  const elsewhere: string[] = []
  page.on('request', (request: Request) => {
    if (request.url().includes('contracts.example')) elsewhere.push(request.url())
  })
  await openSpec(page, team, KEY, spec.slug)
  await (await inDocumentMenu(page, '[data-add-contract]')).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // nothing chosen yet: what is missing is said at its field
  await dialog.locator('[data-contract-add]').click()
  await expect(dialog.locator('[data-contract-field-error]').first()).toBeVisible()
  await expectNoSeriousViolations(page)
  // Windows line ends and a byte order mark: the file is kept as it is
  const text = `\ufeff${largeContract(100, '\r\n')}`
  await dialog.locator('[data-contract-file]').setInputFiles({ name: 'Orders openapi.yaml', mimeType: 'application/yaml', buffer: Buffer.from(text) })
  await expect(dialog.locator('[data-contract-name]')).toHaveValue('Orders-openapi.yaml')
  await dialog.locator('[data-contract-name]').fill(NAME)
  // a double click adds one
  await dialog.locator('[data-contract-add]').dblclick()
  await expect(dialog).toBeHidden()
  await expect(tab(page)).toHaveAttribute('aria-current', 'page')
  await expect(source(page)).toContainText('/orders/part-100:')
  const { items } = await clientOf(team).call('specs.contracts.list', { params: { orgId: team.orgId, specId: spec.id } })
  expect(items.map((c) => c.name)).toEqual([NAME])
  const contract = items[0]!
  expect(await storedMarkdown(team, contract.id)).toBe(text)
  await expectNoSeriousViolations(page)

  // a mistake: one error, at its line, underlined; mended, it is gone
  await openPanel(page, 'checks')
  await expect(checksPanel(page)).toBeVisible()
  await expect(checksPanel(page).locator('[data-check-code]')).toHaveCount(0)
  await selectText(page, 'Read part 3')
  await page.keyboard.type('Read: part: 3')
  const finding = checksPanel(page).locator('[data-check-code="CONTRACT_SYNTAX"]')
  await expect(finding).toHaveCount(1, { timeout: 15_000 })
  await expect(finding).toHaveAttribute('data-check-line', '28')
  await expect(page.locator('.spec-check-error')).not.toHaveCount(0)
  // (the underline cuts the text into pieces: taken back from where the caret stands)
  for (let i = 0; i < ': part: 3'.length; i++) await page.keyboard.press('Backspace')
  await page.keyboard.type(' part 3')
  await expect(checksPanel(page).locator('[data-check-code]')).toHaveCount(0, { timeout: 15_000 })

  // a reference to a web address, in the first route
  await selectText(page, '#/components/schemas/Order')
  await page.keyboard.type('https://contracts.example/a-folder-with-a-long-name/another-one/order.yaml#/Order')
  const refused = checksPanel(page).locator('[data-check-code="CONTRACT_REF_NETWORK"]')
  await expect(refused).toHaveCount(1, { timeout: 15_000 })
  await expect(refused).toHaveAttribute('data-check-line', '15')
  // an address has no place for a line break of its own: it wraps, and none of it is cut off at the panel's edge
  expect(await checksPanel(page).evaluate((panel) => [...panel.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').length)).toBe(0)
  await untilStored(team, contract.id, (md) => md.includes('https://contracts.example/a-folder-with-a-long-name/another-one/order.yaml'), 'the reference')
  expect(elsewhere, 'nothing is fetched').toEqual([])
  // the line ends of the file are those it came with
  expect((await storedMarkdown(team, contract.id)).split('\r\n').length).toBe(text.split('\r\n').length)
})

test('the reading view: a person who reads no YAML finds a route, what goes in and what comes out, and it follows the text', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { spec } = await aSpec(team)
  const contract = await addContract(team, spec, SMALL)
  const reader = team.people[VIEWER]!.page
  await openContract(reader, team, spec, contract)
  // no control to change it: the text is read, and the buttons are not there
  expect(await isInDocumentMenu(reader, '[data-contract-actions], [data-contract-action], [data-add-contract]')).toBe(false)
  await expect(source(reader).locator('xpath=ancestor-or-self::*[@contenteditable][1]')).toHaveAttribute('contenteditable', 'false')

  await view(reader, 'read').click()
  await expect(view(reader, 'read')).toHaveAttribute('aria-current', 'page')
  await expect(reading(reader).locator('[data-contract-route]')).toHaveCount(2)
  const order = reading(reader).locator('[data-contract-route="GET /orders/{id}"]')
  await order.getByRole('button').first().focus()
  await reader.keyboard.press('Enter')
  await expect(order.locator('[data-contract-input="id"]')).toBeVisible()
  await expect(order.locator('[data-contract-output="200"]')).toContainText('total')
  await expect(order.locator('[data-contract-example]')).toContainText('"total"')
  await expect(order.locator('[data-contract-requirements]')).toHaveAttribute('data-contract-requirements', '1.1')
  await expectNoSeriousViolations(reader)
  await reader.setViewportSize({ width: 320, height: 700 })
  expect(await fits(reader), 'no sideways scroll at 320 px').toBe(true)
  await reader.setViewportSize({ width: 1280, height: 800 })
  await reading(reader).locator('[data-contract-search]').fill('health')
  await expect(reading(reader).locator('[data-contract-route]')).toHaveCount(1)
  await reading(reader).locator('[data-contract-search]').fill('nothing like it')
  await expect(reading(reader).locator('[data-contract-count]')).toHaveAttribute('data-contract-count', '0')
  await reading(reader).locator('[data-contract-search]').fill('')

  // someone else types: the reader sees it without a reload
  const editor = team.people[EDITOR]!.page
  await openContract(editor, team, spec, contract)
  await selectText(editor, 'Does it run')
  await editor.keyboard.type('Is the service up')
  await expect(reading(reader)).toContainText('Is the service up', { timeout: 15_000 })
  // to the line, and back
  await order.locator('[data-contract-line]').click()
  await expect(source(reader)).toBeVisible()
  await expect(view(reader, 'source')).toHaveAttribute('aria-current', 'page')
  await reader.goBack()
  await expect(reading(reader)).toBeVisible()
  await reloadShown(reader, team, reading(reader))
})

test('the search finds a contract by a route, a field and a comment, and opens each at its place', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { spec } = await aSpec(team)
  const lines = (from: number, count: number) => Array.from({ length: count }, (_, i) => `    Filler${from + i}: { type: string }`).join('\n')
  const contract = await addContract(team, spec, SMALL.replace('    Order:\n', `${lines(0, 150)}\n    Order:\n`).replace('total: { type: number }', 'total: { type: number, description: With the deposit of the crate }'))
  const reader = team.people[VIEWER]!.page
  await openSpec(reader, team, KEY, spec.slug)
  const option = reader.locator('[data-search-option]').filter({ hasText: NAME })
  const search = async (words: string) => {
    await expect(async () => {
      const box = await searchBox(reader)
      await box.fill('')
      // the results of the words before stay until these are answered
      const answer = reader.waitForResponse((response) => new URL(response.url()).searchParams.get('q') === words, { timeout: 5_000 })
      await box.fill(words)
      await answer
      await expect(option.first()).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
  }

  // the words of a route: it is open, on the screen, with the focus on it
  await search('read an order')
  await option.first().click()
  const order = reading(reader).locator('[data-contract-route="GET /orders/{id}"]')
  await expect(order.locator('[data-contract-output="200"]')).toBeVisible()
  await expect(order.getByRole('button').first()).toBeFocused()
  await expect(reading(reader).locator('[data-contract-route] [aria-expanded="true"]')).toHaveCount(1)

  // the words of a field: its schema, far down in the source
  await search('deposit crate')
  await option.first().click()
  await expect(view(reader, 'source')).toHaveAttribute('aria-current', 'page')
  const selected = () => reader.evaluate(() => window.getSelection()?.toString())
  await expect.poll(selected).toBe('Order:')
  const shown = () => reader.evaluate(() => {
    const rect = window.getSelection()!.getRangeAt(0).getBoundingClientRect()
    return rect.top >= 0 && rect.bottom <= window.innerHeight
  })
  await expect.poll(shown).toBe(true)
  // scrolled away, the same result shows it again
  await reader.evaluate(() => window.getSelection()?.removeAllRanges())
  await search('deposit crate')
  await option.first().click()
  await expect.poll(selected).toBe('Order:')

  // a comment on it
  await clientOf(team).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: contract.id }, body: { anchor: { type: 'document' }, body: 'Is the crate returnable by post?' } })
  await search('returnable')
  await expect(option.first()).toHaveAttribute('data-search-option', 'comment')
  await option.first().click()
  await expect(reader).toHaveURL(new RegExp(`/contract/${contract.id}\\?thread=`))
  await expect(reader.getByText('Is the crate returnable by post?').first()).toBeVisible()
})

test('two breaking changes: listed since the approval, named by the Approve dialog, and each asks for a reason where the policy does', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { spec } = await aSpec(team)
  const contract = await addContract(team, spec, SMALL)
  const { page, consoleGuard } = team.owner
  const design = page.locator('[data-workflow-phase="design"]')
  await openContract(page, team, spec, contract)
  await showTab(page, 'history')
  await expect(design.locator('[data-step-contracts="1"]')).toBeVisible()
  await pressStep(page, 'design', 'approve')
  const approve = page.locator('[data-settings-dialog="approve-phase"]')
  await expect(approve.locator(`[data-approve-contract="${NAME}"]`)).toContainText(en('specs.contracts.approval.first'))
  await approve.locator('[data-approve-confirm]').click()
  await expect(approve).toBeHidden()
  await expect(approvedNotice(page)).toBeVisible()
  // approved with Design: what anyone types from here is a suggestion, and nothing can replace the file
  expect(await isInDocumentMenu(page, '[data-contract-action="replace"]')).toBe(false)
  // #1121: the button to add one more stays, and says what keeps it from adding
  await (await inDocumentMenu(page, '[data-add-contract]')).click({ force: true })
  await expect(page.locator('[data-add-contract-locked], [data-page-bar-entries] [data-add-contract] small')).toHaveText(en('specs.contracts.errors.locked'))
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-settings-dialog="add-contract"]')).toHaveCount(0)

  // Design is reopened, and two things the clients read are taken away
  await pressStep(page, 'design', 'reopen')
  const reopen = page.locator('[data-settings-dialog="reopen-phase"]')
  await expect(reopen.locator('[data-reopen-contracts="1"]')).toBeVisible()
  await reopen.locator('[data-reopen-reason]').fill('The total moves to the invoice.')
  await reopen.locator('[data-reopen-confirm]').click()
  await expect(reopen).toBeHidden()
  await expect(page.locator('[data-add-contract-locked]')).toHaveCount(0)
  const after = SMALL.replace('        total: { type: number }\n', '').replace('required: [id, total]', 'required: [id]').replace(/ {2}\/health:\n(?: {4}.*\n)+/, '')
  await (await inDocumentMenu(page, '[data-contract-action="replace"]')).click()
  const replace = page.getByRole('dialog')
  await replace.locator('[data-contract-file]').setInputFiles({ name: NAME, mimeType: 'application/yaml', buffer: Buffer.from(after) })
  await replace.locator('[data-contract-submit]').click()
  await expect(replace).toBeHidden()
  await untilStored(team, contract.id, (md) => md === after, 'the new file')

  await view(page, 'changes').click()
  const comparison = page.locator('[data-contract-comparison="compared"]')
  await expect(comparison).toHaveAttribute('data-contract-breaking', '2')
  await expect(comparison.locator('[data-contract-change-group="breaking"] [data-contract-change]')).toHaveCount(2)
  await expect(comparison).toContainText('GET /health')
  await expect(comparison).toContainText(en('specs.contracts.changes.fieldRemoved', { name: 'total' }))
  await expectNoSeriousViolations(page)

  // the policy: a reason for each
  await (await inDocumentMenu(page, '[data-approval-policy-open]')).click()
  const policy = page.locator('[data-settings-dialog="approval-policy"]')
  await policy.locator('[data-policy-block="breaking-changes"]').check()
  await policy.locator('[data-approval-policy-save]').click()
  await expect(policy).toBeHidden()
  await pressStep(page, 'design', 'approve')
  await expect(approve.locator(`[data-approve-contract="${NAME}"]`)).toHaveAttribute('data-breaking', '2')
  await expect(approve.locator(`[data-approve-contract="${NAME}"]`)).toContainText(en('specs.contracts.approval.breaking_other', { count: 2 }))
  await expect(approve.locator('[data-approve-reason]')).toHaveCount(2)
  await expectNoSeriousViolations(page)
  await approve.locator('[data-approve-confirm]').click()
  await expect(approve.getByText(en('specs.contracts.approval.reasonRequired'))).toHaveCount(2)
  await approve.locator('[data-approve-reason]').first().fill('No client reads it.')
  await approve.locator('[data-approve-reason-all]').click()
  await expect(approve.locator('[data-approve-reason]').nth(1)).toHaveValue('No client reads it.')
  await approve.locator('[data-approve-confirm]').click()
  await expect(approve).toBeHidden()
  await expect(approvedNotice(page)).toBeVisible()
  await openPanel(page, 'approvals')
  await expect(page.locator(`[data-history-contract="${NAME}"][data-breaking="2"]`)).toContainText('No client reads it.')
  // the approved version is the one it is compared with now
  await view(page, 'source').click()
  await view(page, 'changes').click()
  await expect(comparison).toHaveAttribute('data-contract-breaking', '0')
  consoleGuard.check()
})

test('a spec without a contract looks as it did; with the switch off a contract is read and none is added', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { project, spec } = await aSpec(team)
  const plain = await createSpec(team, project.id, { name: 'Without', type: 'feature', flow: 'design-first' })
  const contract = await addContract(team, spec, SMALL)
  const viewer = team.people[VIEWER]!.page
  await openSpec(viewer, team, KEY, plain.slug)
  await expect(viewer.locator('[data-document-tab]')).toHaveCount(3)
  await expect(viewer.locator('[data-step-contracts]')).toHaveCount(0)
  expect(await isInDocumentMenu(viewer, '[data-contract-tab], [data-add-contract]')).toBe(false)
  const editor = team.people[EDITOR]!.page
  await openSpec(editor, team, KEY, plain.slug)
  await expect.poll(() => isInDocumentMenu(editor, '[data-add-contract]')).toBe(true)
  await expect(editor.locator('[data-step-contracts]')).toHaveCount(0)
  expect(await isInDocumentMenu(editor, '[data-contract-tab]')).toBe(false)
  // an address of a contract of another spec, and of none
  team.people[VIEWER]!.consoleGuard.allow(/404/)
  await viewer.goto(`${specsPaths.spec(team.orgSlug, KEY, plain.slug)}/contract/${contract.id}`)
  await expect(viewer.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()

  try {
    await setFlag('specs.contracts', '--deny-org', team.orgSlug)
    await reloadShown(editor, team, editor.locator(`[data-spec-page="${plain.slug}"]`))
    expect(await isInDocumentMenu(editor, '[data-add-contract]')).toBe(false)
    await openContract(editor, team, spec, contract)
    await expect(source(editor)).toContainText('/orders/{id}:')
    await view(editor, 'read').click()
    await expect(reading(editor).locator('[data-contract-route]')).toHaveCount(2)
    expect(await isInDocumentMenu(editor, '[data-contract-actions], [data-contract-action]')).toBe(false)
  } finally {
    await setFlag('specs.contracts', '--remove-deny-org', team.orgSlug)
  }
})

test('@perf a file of 100 routes opens in under 2 seconds', async ({ browser, specsTeam, browserName }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const page = team.people[EDITOR]!.page
  const development = (await (await page.request.get(`${stack.web}/`)).text()).includes('/@vite/client')
  test.skip(development || browserName !== 'chromium', 'the budget is the built app\'s, in Chromium (cloud:dev --web=dist)')
  const { spec } = await aSpec(team)
  await addContract(team, spec, largeContract(100))
  await openSpec(page, team, KEY, spec.slug)
  const times: number[] = []
  for (let i = 0; i < 5; i++) {
    await reloadShown(page, team, page.locator('[data-editor-ready="true"]'))
    const open = await inDocumentMenu(page, `[data-contract-tab="${NAME}"]`)
    const started = Date.now()
    await open.click()
    await page.waitForFunction(() => document.querySelector('[data-spec-contract] pre.spec-source')?.textContent?.includes('/orders/part-100:'))
    times.push(Date.now() - started)
    await page.locator('[data-document-tab]').first().click()
  }
  console.log(`[specs-api-contract] 100 routes opened in ${times.join(', ')} ms`)
  expect(Math.max(...times)).toBeLessThan(2000)
})
