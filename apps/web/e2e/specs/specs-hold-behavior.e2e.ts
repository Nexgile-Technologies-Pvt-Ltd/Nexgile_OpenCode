/**
 * IMP-2 in the web app on the local stack (a fresh organisation per test, the account's own copy of the fake GitHub's
 * `shop-demo` with a discount that no test holds): **Rules without a test** on the Impact tab, and **Hold today's
 * behaviour**.
 *
 * - Without the agent's machine nobody knows which rules have a test: they are listed, and none is chosen. By keyboard an
 *   Editor holds the discount with automated tests and a neighbour by hand: one work item before the spec's own, with the
 *   three values around the limit, and a draft test case; the item of the change asks before it starts in the cloud; a
 *   Viewer reads and presses nothing; the project's activity names it; the switch; axe, 320 px.
 * - In a repository without one test file nobody needs that machine: its rules have no test, they are chosen, and the item says that
 *   the first test may bring what runs it. The sentence for an auditor says that there is no test.
 * - With the agent's machine (runner containers, `NEXGILE_DEV_RUNNERS=provider`, docs/cloud/local-stack.md) the whole way:
 *   the rule with a test is not listed; the item runs in the cloud, where a scripted model writes the tests; the check of
 *   its pull request finds no product file, and warns once one is changed; after the change exactly the test of the
 *   changed rule fails, and only that one gets a new value.
 *
 * - With a real model (`@nightly`, `realModel`): the tests it writes pass on the code as it is, name the rules they hold, and each
 *   fails when its rule changes; then it makes the change, and only the test of the changed rule gets a new value.
 *
 * Which rule has a test, who may hold one and what the check compares are tested in platform-api
 * (`holds.integration.ts`, `impact.integration.ts`, `drift.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, landingPush, SHOW_BRANCH, startThreadsWithoutAsking } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { runBunTest } from './support/journey/acceptance.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'SHP'

const DISCOUNT = 'src/checkout/discount.ts'
const CART = 'src/checkout/cart.ts'
const discountCode = (cents: string) => `/** An order of this much or more gets the discount. */
const DISCOUNT_FROM_CENTS = ${cents}

/** The discount of an order in cents: 5 percent, rounded down to a whole cent. */
export function discountCents(totalCents: number): number {
  if (totalCents < DISCOUNT_FROM_CENTS) return 0
  return Math.floor((totalCents * 5) / 100)
}
`
const DEMO = join(import.meta.dirname, '../../../../infra/dev/fixtures/shop-demo')
/** The shop as it is: the cart takes the discount off, which has no test; the limit of the cart has one. */
const SHOP_FILES = {
  [DISCOUNT]: discountCode('10_000'),
  [CART]: `import { discountCents } from './discount.ts'\n${readFileSync(join(DEMO, CART), 'utf8').replace(/\}\n$/, `
  /** What the customer pays, in cents. */
  payableCents(): number {
    const total = this.totalCents()
    return total - discountCents(total)
  }
}
`)}`,
  'src/checkout/cart.test.ts': `import { expect, test } from 'bun:test'
import { saveProduct } from '../catalog/products.ts'
import { Cart } from './cart.ts'

test('REQ-CHK-001: 9 and 10 of one product fit, 11 do not', () => {
  saveProduct({ id: 'mug', name: 'Mug', category: 'cups', priceCents: 900, stock: 100 })
  for (const quantity of [9, 10]) {
    const cart = new Cart()
    cart.add('mug', quantity)
    expect(cart.lines).toEqual([{ productId: 'mug', quantity }])
  }
  expect(() => new Cart().add('mug', 11)).toThrow('too_many')
})
`,
}
const RULES = {
  cart: 'A cart holds at most 10 of one product.',
  discount: 'An order of 100.00 EUR or more gets 5 percent off.',
  rounded: 'The discount is rounded down to a whole cent.',
  once: 'An order gets the discount once.',
}
const FEATURE = ['# Checkout', '', '## Requirements', '', `- REQ-CHK-001 ${RULES.cart}`, `- REQ-CHK-002 ${RULES.discount}`, `- REQ-CHK-003 ${RULES.rounded}`, `- REQ-CHK-004 ${RULES.once}`, ''].join('\n')
const REQUIREMENTS = ['# Requirements Document', '', '### Requirement 1: Discount', '', '**User Story:** As the shop, I want fewer discounts, so that we earn more.', '', '#### Acceptance Criteria', '', '1. WHEN an order is 150.00 EUR or more THEN the shop SHALL take 5 percent off', ''].join('\n')
const PLAN = ['# Implementation Plan', '', '- [ ] 1. Raise the limit of the discount to 150.00 EUR', '  - _Requirements: 1.1_', ''].join('\n')

const impactUrl = (team: SpecsTeam, slug: string, query = '') => `${specsPaths.project(team.orgSlug, KEY)}/s/${slug}/impact${query}`
const tab = (page: Page) => page.locator('[data-impact-tab]')
const without = (page: Page) => tab(page).locator('[data-impact-without-test]')
const rule = (page: Page, words: string) => without(page).locator('[data-impact-rule]').filter({ hasText: words })
const held = (page: Page, words: string) => tab(page).locator('[data-impact-held-rule]').filter({ hasText: words })
const holds = (page: Page) => tab(page).locator('[data-impact-holds]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

/** The shop's project: a feature whose rules rest on its code, and a spec that raises the limit of the discount, with one task. */
async function shop(team: SpecsTeam, gitRepositoryId: string, codeOf: (path: string) => Promise<string>) {
  const owner = clientOf(team)
  const { orgId } = team
  const project = await createProject(team, { name: 'Corner shop', key: KEY, visibility: 'private' })
  const at = { orgId, projectId: project.id }
  for (const [email, role] of [[EDITOR, 'editor'], [VIEWER, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  await owner.call('specs.repositories.connect', { params: at, body: { gitRepositoryId } })
  const feature = await owner.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'checkout', title: 'Checkout' } })
  await seedDocument(team, feature.id, FEATURE)
  for (const [anchor, path, words] of [['REQ-CHK-001', CART, 'MAX_PER_LINE)'], ['REQ-CHK-002', DISCOUNT, 'totalCents <'], ['REQ-CHK-003', DISCOUNT, 'Math.floor'], ['REQ-CHK-004', DISCOUNT, 'export function']] as const) {
    const lines = (await codeOf(path)).split('\n')
    const line = lines.findIndex((l) => l.includes(words)) + 1
    expect(line, `${path} has ${words}`).toBeGreaterThan(0)
    await owner.call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor, target: { kind: 'code', path, lineFrom: line, lineTo: line, quote: lines[line - 1]! } } }, { idempotencyKey: randomUUID() })
  }
  const spec = await owner.call('specs.specs.create', { params: at, body: { name: 'Discount from 150', type: 'feature', flow: 'requirements-first', features: [feature.id] } })
  const { documents } = await owner.call('specs.specs.get', { params: { orgId, specId: spec.id } })
  const documentId = (kind: string) => documents.find((d) => d.kind === kind)!.id
  await seedDocument(team, documentId('requirements'), REQUIREMENTS)
  await seedDocument(team, documentId('tasks'), PLAN)
  const rules = (await owner.call('specs.featureRules.list', { params: { orgId, documentId: feature.id } })).items
  await owner.call('specs.ruleChanges.create', { params: { orgId, specId: spec.id }, body: { criterionId: '1.1', ruleId: rules.find((r) => r.ref === 'REQ-CHK-002')!.id, action: 'change' } })
  await owner.call('specs.workItems.generate', { params: { orgId, specId: spec.id } })
  return { project, spec, documentId }
}
const itemOf = (team: SpecsTeam, key: string) => clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })

test('IMP-2: rules without a test: held by keyboard, one of them by hand; one item before the change, with the values around the limit; the change asks before it starts; a Viewer, the activity, the switch; axe, 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['shop-demo'] })
  const { id: repositoryId, fullName } = repositories[0]!
  await fakeGithub.pushCommit(fullName, SHOP_FILES, 'A discount')
  const { spec } = await shop(team, repositoryId, async (path) => (await fakeGithub.readFile(fullName, path, 'main'))!)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  await openShown(editor, team, impactUrl(team, spec.slug), tab(editor))
  await tab(editor).locator('[data-impact-look="first"]').click()
  await expect(without(editor)).toBeVisible({ timeout: 60_000 })
  // the machine is asleep: nobody knows it of any rule, so none is chosen
  await expect(tab(editor).locator('[data-impact-sentence]')).toContainText('It is not known whether 3 of these rules have a test.')
  await expect(without(editor)).toHaveAttribute('data-impact-without-test', '3')
  await expect(without(editor).locator('[data-impact-rule-tested="unknown"]')).toHaveCount(3)
  await expect(without(editor).getByRole('heading', { level: 2 })).toHaveText(`${en('specs.impact.hold.titleUnknown')} (3)`)
  await expect(without(editor)).toContainText(en('specs.impact.hold.introUnknown'))
  const action = without(editor).locator('[data-impact-hold]')
  await expect(action).toBeDisabled()
  await expect(rule(editor, RULES.discount).locator('[data-impact-rule-values]')).toHaveText('Values to test: 99.99, 100.00 and 100.01')
  await expectNoSeriousViolations(editor, { include: '[data-impact-tab]' })

  // the discount by tests, the rounding by hand
  await rule(editor, RULES.discount).locator('[data-impact-rule-choose]').press('Space')
  await rule(editor, RULES.rounded).locator('[data-impact-rule-choose]').press('Space')
  await rule(editor, RULES.rounded).locator('[data-impact-rule-by-hand]').press('Space')
  await expect(without(editor)).toContainText('2 of 3 chosen')
  await expectNoSeriousViolations(editor, { include: '[data-impact-tab]' })
  await holds(editor).screenshot({ path: test.info().outputPath('rules-without-a-test.png') })
  await action.press('Enter')
  const made = tab(editor).locator('[data-impact-held-items]')
  await expect(made).toBeFocused({ timeout: 30_000 })
  const key = (await made.getAttribute('data-impact-held-items'))!
  expect(key).toMatch(/^SHP-\d+$/)
  await expect(made).toHaveText(`${key} was made for 2 rules.`)
  await expect(without(editor)).toHaveAttribute('data-impact-without-test', '1')
  await expect(held(editor, RULES.discount)).toContainText(en('specs.impact.hold.testsChange_zero'))
  await expect(held(editor, RULES.rounded)).toContainText(en('specs.impact.hold.testsStay_zero'))
  await expect(held(editor, RULES.rounded).getByRole('link', { name: 'TC-1' })).toBeVisible()
  await expectNoSeriousViolations(editor, { include: '[data-impact-tab]' })
  await editor.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await holds(editor).screenshot({ path: test.info().outputPath('held-320.png') })
  await editor.setViewportSize({ width: 1280, height: 800 })

  // held already: another try makes nothing twice, and the last rule joins an item of its own
  const { report } = await clientOf(team).call('specs.impact.get', { params: { orgId, specId: spec.id }, query: {} })
  const again = await clientOf(team).call('specs.impact.hold', { params: { orgId, specId: spec.id }, body: { reportId: report!.id, rules: report!.groups.rules.entries.filter((e) => e.hold).map((e) => ({ key: e.key })) } })
  expect(again.items).toMatchObject([{ key, rules: 2, isNew: false }])

  // the item stands before the change, says what to do, and the change waits for it
  await made.getByRole('link', { name: key }).click()
  const item = editor.locator(`[data-work-item="${key}"]`)
  await expect(item).toContainText('Assert what the code does today, also when it looks wrong.')
  await expect(item).toContainText('99.99, 100.00 and 100.01')
  await expect(item).toContainText('By hand: carry out TC-1')
  expect((await itemOf(team, 'SHP-1')).waitsFor.map((d) => d.key)).toEqual([key])
  await openShown(editor, team, specsPaths.item(team.orgSlug, KEY, 'SHP-1'), editor.locator('[data-item-waits-for]'))
  await expect(editor.locator('[data-item-waits-for]')).toContainText(key)
  await editor.locator('[data-run-in-cloud]').click()
  const dialog = editor.locator('dialog[data-settings-dialog="run-in-cloud"]')
  await expect(dialog.locator('[data-run-waits-for]')).toContainText(key)
  await expect(dialog.locator('[data-run-start]')).toHaveText(en('specs.cloudRun.dialog.startAnyway'))
  await dialog.screenshot({ path: test.info().outputPath('start-anyway.png') })
  await editor.keyboard.press('Escape')
  // and in the plan of the spec it is the first line
  await openShown(editor, team, `${specsPaths.project(team.orgSlug, KEY)}/s/${spec.slug}/tasks`, editor.locator('[data-task-id]').first())
  await expect(editor.locator('[data-task-id]').first()).toContainText('Write tests of how src/checkout behaves today')

  await openShown(viewer, team, impactUrl(team, spec.slug), held(viewer, RULES.discount))
  await expect(rule(viewer, RULES.once)).toBeVisible()
  await expect(tab(viewer).getByRole('button')).toHaveCount(0)
  await expect(tab(viewer).locator('[data-impact-rule-choose]')).toHaveCount(0)

  // the activity of the project says it
  await openShown(viewer, team, specsPaths.project(team.orgSlug, KEY), viewer.getByText(/asked for tests of how the rules that .* touches behave today/).first())

  await setFlag('specs.hold_behavior', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, impactUrl(team, spec.slug), rule(editor, RULES.once))
    await expect(tab(editor).locator('[data-impact-hold]')).toHaveCount(0)
  } finally {
    await setFlag('specs.hold_behavior', '--remove-deny-org', team.orgSlug)
  }
})

test('QAL-2: a repository without one test: that is known while the machine sleeps, the item lets the first test bring its tool, and the page and the map say that there is none', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['shop-demo'] })
  const { id: repositoryId, fullName } = repositories[0]!
  const code = Object.entries(await fakeGithub.readFiles(fullName, 'main')).filter(([path]) => !/test/i.test(path))
  await fakeGithub.pushCommit(fullName, { ...Object.fromEntries(code), [DISCOUNT]: SHOP_FILES[DISCOUNT], [CART]: SHOP_FILES[CART] }, 'A shop without tests', { replace: true })
  const { spec, project } = await shop(team, repositoryId, async (path) => (await fakeGithub.readFile(fullName, path, 'main'))!)
  const editor = team.people[EDITOR]!.page

  await openShown(editor, team, impactUrl(team, spec.slug), tab(editor))
  await tab(editor).locator('[data-impact-look="first"]').click()
  await expect(without(editor)).toBeVisible({ timeout: 60_000 })
  // nobody woke the machine, and the page says that it sleeps
  await expect(tab(editor).locator('[data-impact-look="wake"]')).toBeVisible()
  await expect(without(editor).getByRole('heading', { level: 2 })).toHaveText(`${en('specs.impact.hold.title')} (3)`)
  await expect(without(editor)).toContainText(en('specs.impact.hold.intro'))
  await expect(without(editor)).not.toContainText(en('specs.impact.hold.notKnown'))
  await expect(without(editor)).toContainText('3 of 3 chosen')
  await holds(editor).screenshot({ path: test.info().outputPath('no-tests-at-all.png') })
  await without(editor).locator('[data-impact-hold]').click()
  const made = tab(editor).locator('[data-impact-held-items]')
  const key = (await made.getAttribute('data-impact-held-items', { timeout: 30_000 }))!

  await made.getByRole('link', { name: key }).click()
  const item = editor.locator(`[data-work-item="${key}"]`)
  await expect(item).toContainText('Do not change the code of the product.')
  await expect(item).toContainText('If the repository has no tests yet, set up what its language and its build use most')
  await expect(item).toContainText('only tests, what tests read, and what it takes to run them')
  // each line has its tests by now: the item writes tests, so none are offered for its lines; for the change they are
  await expect(item.locator('[data-line-tests="none"]').first()).toBeVisible()
  await expect(item.locator('[data-item-draft-tests]')).toHaveCount(0)
  await openShown(editor, team, specsPaths.item(team.orgSlug, KEY, 'SHP-1'), editor.locator('[data-item-draft-tests]'))

  const { items } = await clientOf(team).call('specs.projectDocs.list', { params: { orgId, projectId: project.id }, query: { kind: 'feature' } })
  await openShown(editor, team, `${specsPaths.spec(team.orgSlug, KEY, spec.slug)}?sheet=links:${encodeURIComponent(`document:${items[0]!.id}`)}`, editor.locator('[data-evidence-summary]'))
  await expect(editor.locator('[data-evidence-summary]')).toContainText(/, no test yet\.$/)
})

const DISCOUNT_TEST = 'src/checkout/discount.test.ts'
const ROUNDING_TEST = 'src/checkout/rounding.test.ts'
/** What the scripted thread writes: how the code behaves today, a value below, at and above the limit. */
const discountTest = ([below, at, above]: [[number, number], [number, number], [number, number]]) => `import { expect, test } from 'bun:test'
import { discountCents } from './discount.ts'

test('REQ-CHK-002: the discount below, at and above its limit', () => {
  expect(discountCents(${below[0]})).toBe(${below[1]})
  expect(discountCents(${at[0]})).toBe(${at[1]})
  expect(discountCents(${above[0]})).toBe(${above[1]})
})
`
const ROUNDED = `import { expect, test } from 'bun:test'
import { discountCents } from './discount.ts'

test('REQ-CHK-003: a half cent is not given', () => {
  expect(discountCents(20_010)).toBe(1_000)
})
`
const TODAY = discountTest([[9_999, 0], [10_000, 500], [10_001, 500]])
const AFTER = discountTest([[14_999, 0], [15_000, 750], [15_001, 750]])
const write = (path: string, text: string) => `cat > ${path} <<'END_OF_FILE'\n${text}END_OF_FILE`
const TESTS = 'bun test 2>&1'

const fencedJson = (value: unknown) => `Here is my answer.\n\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\`\n`

/**
 * The demo shop up to the item that writes the tests: its rules are looked at with the agent's machine (`model` answers), and the
 * discount and its rounding are held. `run` starts an item in the cloud and answers the number of its pull request.
 */
async function holdInTheDemoShop(team: SpecsTeam, { fakeGithub, model }: { fakeGithub: FakeGithubHelpers; model: { baseUrl: string; model: string } }) {
  const { orgId } = team
  const { page } = team.owner
  const owner = clientOf(team)
  const { workspace, installed, route } = await createReadyWorkspace(page, team.org, { fakeGithub, model }, { repository: 'shop-demo', files: SHOP_FILES })
  await startThreadsWithoutAsking(page, route)
  await page.goto('about:blank')
  const { id: repositoryId, fullName } = installed.repositories[0]!
  await owner.call('ai.connections.create', {
    params: { orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await owner.call('ai.policy.get', { params: { orgId } })
  await owner.call('ai.policy.put', { params: { orgId }, body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
  const { project, spec } = await shop(team, repositoryId, async (path) => (await fakeGithub.readFile(fullName, path, 'main'))!)

  // the code is looked at: the rule of the cart has a test, those of the discount have none
  await openShown(page, team, impactUrl(team, spec.slug), tab(page))
  await tab(page).locator('[data-impact-look="first"]').click()
  await tab(page).locator('[data-impact-look="wake"]').click({ timeout: 60_000 })
  await expect(without(page).locator('[data-impact-rule-tested="no"]')).toHaveCount(3, { timeout: 600_000 })
  await expect(without(page)).toHaveAttribute('data-impact-without-test', '3')
  await expect(tab(page).locator('[data-impact-group="rules"]')).toContainText(RULES.cart)
  await expect(rule(page, RULES.cart)).toHaveCount(0)
  await expect(rule(page, RULES.discount).locator('[data-impact-rule-choose]')).toBeChecked()
  await expect(tab(page).locator('[data-impact-sentence]')).toContainText('No test was found for 3 of these rules.')
  await rule(page, RULES.once).locator('[data-impact-rule-choose]').uncheck()
  await holds(page).screenshot({ path: test.info().outputPath('demo-shop.png') })
  await without(page).locator('[data-impact-hold]').click()
  const itemKey = (await tab(page).locator('[data-impact-held-items]').getAttribute('data-impact-held-items', { timeout: 30_000 }))!
  expect(itemKey).toMatch(/^SHP-\d+$/)

  const startNow = (key: string) => owner.call('specs.cloudRuns.create', { params: { orgId, key }, body: { workspaceId: workspace.id, repositoryId } })
  const run = async (key: string, timeout = 300_000) => {
    await startNow(key)
    let number = 0
    await expect.poll(async () => (number = (await fakeGithub.pullRequests(fullName)).find((p) => p.title.startsWith(`${key}: `))?.number ?? 0), { message: `the pull request of ${key}`, timeout, intervals: [2_000] }).toBeGreaterThan(0)
    // GitHub tells of a pull request that `gh` opened; the fake does when it is asked to
    await fakeGithub.sendWebhook('pull_request', undefined, { repo: fullName })
    return number
  }
  /** The check of the pull request's newest commit, or of `sha`, as GitHub shows it. */
  const checkOf = async (number: number, sha?: string) => {
    let head = ''
    await expect.poll(async () => {
      const { items } = await owner.call('specs.drift.checks', { params: { orgId, projectId: project.id }, query: { limit: 20 } })
      const found = items.find((c) => c.pullRequest.number === number && (sha === undefined || c.headSha === sha))
      head = found?.headSha ?? ''
      return found?.status ?? 'none'
    }, { message: `the check of #${number}`, timeout: 300_000, intervals: [1_000] }).toBe('completed')
    const ofHead = async () => (await fakeGithub.checkRuns(fullName, head)).find((r) => r.name === 'Nexgile drift check')
    await expect.poll(async () => (await ofHead())?.status, { timeout: 30_000 }).toBe('completed')
    return (await ofHead())!
  }
  return { fullName, spec, itemKey, run, checkOf, startNow }
}

test.describe("with the agent's machine", () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('IMP-2: the demo shop the whole way: a rule with a test is not listed, the item writes the tests in the cloud, its pull request is checked, and after the change only the test of the changed rule needs a new value', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
    test.setTimeout(1_500_000)
    const team = await specsTeam(browser, [])
    const { page } = team.owner
    /** What each thread was asked, and what its commands answered, by the item it works on. */
    const threads: Record<string, { ask: string; results: string[] }> = {}
    let holdKey = 'SHP-0'
    const model = await scriptedModel((body) => {
      const said = lastUserText(body)
      if (said.includes('# Specs agent job: drift check')) {
        const keys = [...said.matchAll(/<untrusted_work_item key="([^"]+)"/g)].map((m) => m[1]!)
        return { content: fencedJson({ items: keys.map((key) => ({ key, verdict: 'matches', evidence: 'The tests are there.' })), specUpdates: [], unexpected: [] }) }
      }
      const from = askedBy(body)
      if (from === 'reviewer') return { content: autoModeVerdict('allow') }
      if (from === 'coordinator') return { content: 'NO_REPLY' }
      if (from !== 'thread') return undefined
      const messages = (body as { messages: Array<{ role: string; content: unknown }> }).messages
      const first = messages.find((m) => m.role === 'user')?.content
      const ask = typeof first === 'string' ? first : (first as Array<{ text?: string }>).map((p) => p.text ?? '').join('\n')
      const key = /Work item: \[(SHP-\d+)\]/.exec(ask)?.[1]
      const url = /Work item: \[SHP-\d+\]\(([^)\s]+)\)/.exec(ask)?.[1]
      if (!key || !url) return { content: 'Not mine.' }
      const bash = offeredToolName(body, /(^|_)bash$/)!
      const results = toolResultTexts(body)
      threads[key] = { ask, results: [...results] }
      const isTests = key === holdKey
      const title = isTests ? 'Tests of how the checkout behaves today' : 'The discount starts at 150.00 EUR'
      const commands: Array<() => string> = [
        ...(isTests
          ? [() => `${write(DISCOUNT_TEST, TODAY)}\n${write(ROUNDING_TEST, ROUNDED)}\n${TESTS}`]
          // the change alone, then the test of its rule
          : [() => `sed -i 's/10_000/15_000/' ${DISCOUNT} && ${TESTS}; true`, () => `${write(DISCOUNT_TEST, AFTER)}\n${TESTS}`]),
        () => `git add -A && git commit -qm '${key}: ${title}' && ${SHOW_BRANCH}`,
        () => landingPush(body),
        () => `printf 'Work item: [${key}](${url})\\n' | gh pr create --base main --head "$(${SHOW_BRANCH})" --title '${key}: ${title}' --body-file -`,
      ]
      const next = commands[results.length]
      if (next && (results.length > 0 || lastMessageRole(body) === 'user')) return { toolCalls: [{ name: bash, arguments: { command: next() } }] }
      if (results.length === commands.length) return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: title, did: title } }] }
      return { content: 'Reported.' }
    }, { reply: 'OK.' })

    try {
      const { fullName, spec, itemKey, run, checkOf, startNow } = await holdInTheDemoShop(team, { fakeGithub, model })
      holdKey = itemKey

      // the change cannot start before the tests, unless a person says so
      await expect(startNow('SHP-1')).rejects.toMatchObject({ status: 409 })
      const tests = await run(holdKey)
      const { ask, results } = threads[holdKey]!
      expect(ask).toContain('Values to test: 99.99, 100.00 and 100.01')
      expect(ask).toContain('Do not change the code of the product.')
      expect(results[0]).toMatch(/3 pass\s+0 fail/)

      // its check: no product file; one that is changed gets a warning, and is put back
      const good = await checkOf(tests)
      expect(good).toMatchObject({ conclusion: 'success' })
      expect(good.output!.summary).toContain('No file of the product is changed: only tests, and what tests read')
      const bad = await checkOf(tests, await fakeGithub.pushToPullRequest(fullName, tests, { [DISCOUNT]: discountCode('9_000') }, 'And a small repair'))
      expect(bad).toMatchObject({ conclusion: 'neutral' })
      expect(bad.output!.summary).toContain(`it changes files of the product: \`${DISCOUNT}\``)
      expect((await checkOf(tests, await fakeGithub.pushToPullRequest(fullName, tests, { [DISCOUNT]: SHOP_FILES[DISCOUNT] }, 'Leave the product alone'))).conclusion).toBe('success')
      await fakeGithub.mergePullRequest(fullName, tests)
      await expect.poll(async () => (await itemOf(team, holdKey)).status, { timeout: 60_000 }).toBe('done')

      // the change alone breaks exactly the test of the rule it changes; with its new values all pass
      const change = await run('SHP-1')
      const [alone, withValues] = threads['SHP-1']!.results
      expect(alone).toMatch(/2 pass\s+1 fail/)
      expect(alone).toMatch(/\(fail\) REQ-CHK-002/)
      expect(withValues).toMatch(/3 pass\s+0 fail/)
      const changed = await checkOf(change)
      expect(changed).toMatchObject({ conclusion: 'success' })
      expect(changed.output!.summary).toContain(`\`REQ-CHK-002\` changes, so its tests need a new value: \`${DISCOUNT_TEST}\``)
      expect(changed.output!.summary).not.toContain('not changed yet')
      expect(changed.output!.summary).not.toContain('REQ-CHK-003')

      await openShown(page, team, impactUrl(team, spec.slug), held(page, RULES.discount))
      await expect(held(page, RULES.discount)).toContainText(`${en('specs.impact.hold.testsChange_one')} ${DISCOUNT_TEST}`)
      await expect(held(page, RULES.rounded)).toContainText(`${en('specs.impact.hold.testsStay_one')} ${ROUNDING_TEST}`)
      await holds(page).screenshot({ path: test.info().outputPath('demo-shop-held.png') })
    } finally {
      await page.close()
      await deleteWorkspaces(team.org)
    }
  })

  test('IMP-2: a real model writes the tests of the held rules, which pass today and fail when their rule changes, and then makes the change @nightly', async ({ browser, specsTeam, realModel, fakeGithub }) => {
    test.setTimeout(3_600_000)
    const team = await specsTeam(browser, [])
    const { page } = team.owner
    /** The names of the tests of `files` that fail, with `code` in the place of the discount's. */
    const failing = (files: Record<string, string>, code = files[DISCOUNT]!): string[] => {
      const dir = mkdtempSync(join(tmpdir(), 'held-'))
      try {
        for (const [path, text] of Object.entries({ ...files, [DISCOUNT]: code })) {
          mkdirSync(dirname(join(dir, path)), { recursive: true })
          writeFileSync(join(dir, path), text)
        }
        const run = runBunTest(dir)
        expect(run.ran, run.output).toBe(true)
        return run.tests.filter((t) => !t.passed).map((t) => t.name)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
    const headOf = async (fullName: string, number: number) => fakeGithub.readFiles(fullName, (await fakeGithub.pullRequests(fullName)).find((p) => p.number === number)!.head.ref)
    const changedIn = async (fullName: string, number: number) => (await fakeGithub.pullRequestFiles(fullName, number)).map((f) => f.filename)
    try {
      const { fullName, itemKey, run, checkOf } = await holdInTheDemoShop(team, { fakeGithub, model: realModel })
      const tests = await run(itemKey, 1_200_000)
      const held = await headOf(fullName, tests)
      const written = await changedIn(fullName, tests)
      console.info(`[real-model] the tests: ${written.join(', ')}\n${written.map((path) => held[path]).join('\n')}`)
      // only tests, which pass on the code as it is; each fails when its rule changes, and says which rule it holds. With the new
      // screens on the application is tried out too, and the note on how it starts comes with the change: no file of the product
      expect(written.filter((path) => !/\.test\.ts$/.test(path) && path !== '.nexgile/start.json')).toEqual([])
      expect(failing(held)).toEqual([])
      const limit = failing(held, held[DISCOUNT]!.replace('10_000', '15_000'))
      expect(limit.join('\n')).toContain('REQ-CHK-002')
      expect(limit.join('\n')).not.toContain('REQ-CHK-003')
      expect(failing(held, held[DISCOUNT]!.replace('Math.floor', 'Math.ceil')).join('\n')).toContain('REQ-CHK-003')
      const good = await checkOf(tests)
      expect(good.output!.summary).toContain('No file of the product is changed: only tests, and what tests read')
      await fakeGithub.mergePullRequest(fullName, tests)
      await expect.poll(async () => (await itemOf(team, itemKey)).status, { timeout: 60_000 }).toBe('done')

      const change = await run('SHP-1', 1_200_000)
      const after = await headOf(fullName, change)
      console.info(`[real-model] the change: ${(await changedIn(fullName, change)).join(', ')}\n${after[DISCOUNT]}`)
      expect(failing(after)).toEqual([])
      // the tests of before find the change, and only in the rule that it is about
      const old = failing({ ...held, [DISCOUNT]: after[DISCOUNT]! })
      expect(old.join('\n')).toContain('REQ-CHK-002')
      expect(old.join('\n')).not.toContain('REQ-CHK-003')
      const changed = await checkOf(change)
      expect(changed.output!.summary).toContain('`REQ-CHK-002` changes, so its tests need a new value')
      expect(changed.output!.summary).not.toContain('not changed yet')
    } finally {
      const used = realModel.proxy.responses.reduce((sum, r) => ({ input: sum.input + (r.usage?.input ?? 0), output: sum.output + (r.usage?.output ?? 0) }), { input: 0, output: 0 })
      console.info(`[real-model] ${realModel.provider} ${realModel.upstreamModel}: ${realModel.proxy.responses.length} requests, ${used.input} tokens in, ${used.output} out`)
      await page.close()
      await deleteWorkspaces(team.org)
    }
  })
})
