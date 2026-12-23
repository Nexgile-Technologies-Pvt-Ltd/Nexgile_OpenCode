/**
 * RPL-1.2 (#1037): the parity page in the browser, on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`): an old shop and a new one, each a project with its features and rules.
 *
 * - **People decide** (every browser the run has): from the Features page to the empty state and a plan started by
 *   keyboard; a pair by hand; a rule whose limit went from 5 to 7, both numbers marked, with "5 → 7" as the reason to
 *   begin with; the feature with that rule is not kept; a drop that names a second person, who agrees on a page that was
 *   open before; undo; the numbers add up at every step; a Viewer has no button; a member without a role on the old shop
 *   reads names and no rule; another person's change in the meantime is said and not overwritten; the kill switch; an
 *   Owner deletes the plan. axe on the empty state, the list, an entry and the dialogs; 320 px.
 * - **The list as a file** (RPL-1 (#1035)): the plan as a Word file and as a PDF, with the numbers, what is open, the decisions
 *   and both wordings of a rule; without the old words for a member without a role on the old shop; the CSV beside it.
 * - **The agent proposes** (Chromium, with runner containers and the scripted model): the button opens the drawer on a
 *   new chat with the skill Parity and the request; the answer reads one folder, proposes for its ten features and is
 *   stopped; the page shows how far it came without a reload, and Let the agent go on takes the next folder in a new
 *   chat; 20 pairs are accepted by keyboard in one action and taken back in one; accepted again with the decisions: what
 *   is the same is kept, a rule with another limit is changed although the model called it the same.
 *
 * The rules of pairs, decisions and proposals in full, the rights and the timings are tested in platform-api
 * (`parity.integration.ts`, `parity-proposals.integration.ts`), the skill in `test/skill-harness/builtin-skills.test.ts`.
 */
import type { Page } from '@playwright/test'
import { lastMessageRole, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { savedPdf, savedWord } from './support/document-files.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const BEN = 'member@acme.test'
const CAL = 'admin@acme.test'
const VIC = 'viewer@acme.test'
const OLD = 'ALT'
const NEW = 'NEU'
const TEST_MODEL_KEY = 'e2e-fake-model-key'

const parityUrl = (team: SpecsTeam, search = '') => `${specsPaths.project(team.orgSlug, NEW)}/parity${search}`
const plan = (page: Page) => page.locator('[data-parity-plan]')
const numbers = (page: Page) => page.locator('[data-parity-numbers="feature"]')
const row = (page: Page, name: string) => page.locator('[data-parity-row]').filter({ hasText: name })
const entry = (page: Page) => page.locator('[data-parity-item]')
const act = (page: Page, what: string) => page.locator(`[data-parity-act="${what}"]`)
const done = (page: Page) => page.locator('[data-parity-done]')
const state = (page: Page) => entry(page).locator('[data-parity-state]').first()
/** The five numbers of the features; the four states always add up to the total. */
async function counts(page: Page): Promise<string> {
  const n = await numbers(page).evaluate((el) => ['total', 'kept', 'changed', 'dropped', 'open'].map((k) => Number(el.getAttribute(`data-${k}`))))
  expect(n[1]! + n[2]! + n[3]! + n[4]!, 'the states add up').toBe(n[0]!)
  return n.join(' ')
}
const untilCounts = (page: Page, wanted: string) => expect.poll(() => counts(page), { timeout: 15_000 }).toBe(wanted)

const text = (title: string, rules: readonly string[]) => [`# ${title}`, '', '## Requirements', '', ...rules.map((r) => `- ${r}`), ''].join('\n')

/** A feature of a project with its rules, in a folder when `parentId` is given. */
async function feature(team: SpecsTeam, projectId: string, title: string, rules: readonly string[], parentId?: string): Promise<string> {
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'feature', name, title } })
  if (parentId) await clientOf(team).call('specs.features.move', { params: { orgId: team.orgId, documentId: doc.id }, body: { parentId } })
  if (rules.length > 0) await seedDocument(team, doc.id, text(title, rules))
  return doc.id
}

async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
}
const wide = (page: Page) => page.setViewportSize({ width: 1280, height: 900 })

test('RPL-1.2: people start a plan, pair, decide with a second person and undo; who sees what; a change in the meantime; the kill switch; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const old = await createProject(team, { name: 'Alter Laden', key: OLD, visibility: 'private' })
  const shop = await createProject(team, { name: 'Neuer Laden', key: NEW, visibility: 'private' })
  for (const project of [old, shop]) {
    await addProjectMember(team, project.id, ANA, 'editor')
    await addProjectMember(team, project.id, CAL, 'editor')
    await addProjectMember(team, project.id, VIC, 'viewer')
  }
  await addProjectMember(team, shop.id, BEN, 'viewer')
  await feature(team, old.id, 'Warenkorb', ['REQ-CART-001 The system shall keep a cart for 7 days.', 'REQ-CART-002 The system shall take at most 5 pieces of an article.'])
  await feature(team, old.id, 'Order by fax', ['REQ-FAX-001 The system shall print an order that comes by fax.'])
  await feature(team, old.id, 'Search', [])
  await feature(team, shop.id, 'Basket', ['REQ-BASK-001 The system shall keep a basket for 7 days.', 'REQ-BASK-002 The system shall take at most 7 pieces of an article.'])
  await feature(team, shop.id, 'Find articles', [])
  await feature(team, shop.id, 'Wish lists 💛', [])
  const ana = team.people[ANA]!.page
  const cal = team.people[CAL]!.page
  const vic = team.people[VIC]!.page
  const ben = team.people[BEN]!.page

  // the way in, and nothing there yet
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, NEW)}/features`, ana.locator('[data-features-list]'))
  await ana.locator('[data-parity-link]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-parity-none]')).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'main' })
  await openShown(vic, team, parityUrl(team), vic.locator('[data-parity-none]'))
  await expect(vic.locator('[data-parity-start]')).toHaveCount(0)
  await expect(vic.getByText(en('specs.parity.emptyReader'))).toBeVisible()

  // a plan started by keyboard; what is missing is said, and the field takes the focus
  await ana.locator('[data-parity-start]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-parity-name]')).toBeFocused()
  await ana.keyboard.press('Enter')
  await expect(ana.getByText(en('specs.parity.form.nameMissing'))).toBeVisible()
  await expect(ana.locator('[data-parity-name]')).toBeFocused()
  await ana.keyboard.type('Alt nach neu')
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-parity-old]')).toBeFocused()
  await ana.locator('[data-parity-old]').selectOption({ label: 'Alter Laden' })
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form')
  await wide(ana)
  await ana.locator('[data-parity-save]').focus()
  await ana.keyboard.press('Enter')
  await expect(plan(ana)).toBeVisible()
  await untilCounts(ana, '3 0 0 0 3')
  await expect(ana).toHaveURL(/\/parity\?plan=[0-9a-f-]{36}$/)
  // the other pages see it without a reload
  await expect(plan(vic)).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'the list')
  await wide(ana)

  // a pair by hand; the feature cannot be decided before, and is not kept while a rule differs
  await row(ana, 'Warenkorb').locator('[data-parity-open]').first().click()
  await expect(entry(ana)).toBeVisible()
  await expect(entry(ana).locator('h2')).toBeFocused()
  await expect(act(ana, 'keep')).toHaveCount(0)
  await ana.locator('[data-parity-pair]').click()
  await ana.locator('[data-parity-pair-search]').fill('bask')
  await expect(ana.locator('[data-parity-choice]')).toHaveCount(1)
  await ana.keyboard.press('Tab')
  await ana.keyboard.press('Space')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.locator('[data-parity-pair-save]').click()
  await expect(entry(ana).locator('[data-parity-side="new"]')).toContainText('Basket')
  await expect(done(ana)).toBeFocused()

  // the rule with another limit: paired among the rules of the feature it lives in now
  await row(ana, 'REQ-CART-002').locator('[data-parity-open]').first().click()
  await expect(entry(ana).locator('h2')).toHaveText('Warenkorb: REQ-CART-002')
  await ana.locator('[data-parity-pair]').click()
  await expect(ana.locator('[data-parity-choice]')).toHaveCount(2)
  await ana.locator('[data-parity-choice]').filter({ hasText: 'REQ-BASK-002' }).locator('input').check()
  await ana.locator('[data-parity-pair-save]').click()
  await expect(entry(ana).locator('[data-parity-numbers-differ]')).toHaveText(en('specs.parity.detail.numbersDiffer', { old: '5', new: '7' }))
  await expect(entry(ana).locator('mark')).toHaveText(['5', '7'])
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'an entry')
  await act(ana, 'change').click()
  await expect(ana.locator('[data-parity-reason]')).toHaveValue('5 → 7')
  await ana.locator('[data-parity-reason]').fill('')
  await ana.locator('[data-parity-reason-confirm]').click()
  await expect(ana.getByText(en('specs.parity.decide.reasonMissing'))).toBeVisible()
  await fits(ana, 'the reason')
  await wide(ana)
  await ana.locator('[data-parity-reason]').fill('7 statt 5: most people bought twice.')
  await ana.locator('[data-parity-reason-confirm]').click()
  await expect(state(ana)).toHaveAttribute('data-parity-state', 'changed')
  await ana.locator('[data-parity-parent]').click()
  await expect(entry(ana).locator('h2')).toHaveText('Warenkorb')
  await expect(act(ana, 'change')).toBeVisible()
  await expect(act(ana, 'keep')).toHaveCount(0)

  // Back goes to the list, with the focus on the row it came from; the history of the browser does the same
  await ana.locator('[data-parity-back]').click()
  await expect(row(ana, 'Warenkorb').locator('[data-parity-open]').first()).toBeFocused()
  await ana.goBack()
  await expect(entry(ana)).toBeVisible()
  await ana.goForward()
  await expect(plan(ana)).toBeVisible()

  // a drop names a second person, and waits: it is open until then
  await openShown(cal, team, parityUrl(team), plan(cal))
  await row(ana, 'Order by fax').locator('[data-parity-tick]').check()
  await act(ana, 'drop').click()
  await ana.locator('[data-parity-reason]').fill('No fax came in for two years.')
  // any owner or admin, and everybody of the project but herself; Ben has no role on the old one and could not check it
  await expect(ana.locator('[data-parity-second] option')).toHaveCount(5)
  team.people[ANA]!.consoleGuard.allow(/\/parity\/[0-9a-f-]{36}\/decisions/)
  await ana.locator('[data-parity-second]').selectOption(userIdOf(team, BEN))
  await ana.locator('[data-parity-reason-confirm]').click()
  await expect(ana.locator('dialog[open] [data-specs-problem]')).toHaveText(en('specs.parity.errors.secondCannotRead'))
  await ana.locator('[data-parity-second]').selectOption(userIdOf(team, CAL))
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.locator('[data-parity-reason-confirm]').click()
  await expect(done(ana)).toBeFocused()
  await untilCounts(ana, '3 0 0 0 3')
  await expect(row(ana, 'Order by fax').locator('[data-parity-waiting]')).toBeVisible()
  await row(ana, 'Order by fax').locator('[data-parity-tick]').check()
  await expect(act(ana, 'agree')).toHaveCount(0)

  // Cal's page was open: the note leads to it, and agreeing drops it
  await cal.locator('[data-parity-note="waiting"]').click()
  await expect(cal.locator('[data-parity-row]')).toHaveCount(1)
  await cal.locator('[data-parity-tick-all]').check()
  await act(cal, 'agree').click()
  await untilCounts(cal, '3 0 0 1 2')
  await untilCounts(ana, '3 0 0 1 2')

  // kept, taken back in one step, and not after somebody else changed it
  await row(ana, 'Search').locator('[data-parity-open]').first().click()
  await ana.locator('[data-parity-pair]').click()
  await ana.locator('[data-parity-choice]').filter({ hasText: 'Find articles' }).locator('input').check()
  await ana.locator('[data-parity-pair-save]').click()
  await act(ana, 'keep').click()
  await expect(state(ana)).toHaveAttribute('data-parity-state', 'kept')
  await ana.locator('[data-parity-undo]').click()
  await expect(state(ana)).toHaveAttribute('data-parity-state', 'open')
  await expect(ana.locator('[data-parity-undo]')).toHaveCount(0)
  await act(ana, 'keep').click()
  await expect(ana.locator('[data-parity-undo]')).toBeVisible()
  await openShown(cal, team, `${parityUrl(team)}${new URL(ana.url()).search}`, entry(cal))
  await act(cal, 'reopen').click()
  await expect(state(ana)).toHaveAttribute('data-parity-state', 'open')
  team.people[ANA]!.consoleGuard.allow(/\/parity\/[0-9a-f-]{36}\/undo/)
  await ana.locator('[data-parity-undo]').click()
  await expect(ana.locator('[data-specs-problem]')).toContainText(en('specs.parity.errors.changedSince'))
  await expect(entry(ana).locator('[data-parity-event="reopened"]')).toHaveCount(1)

  // a Viewer reads both sides and changes nothing; someone without a role on the old shop reads names, and no rule
  await openShown(vic, team, parityUrl(team, '?level=rule'), row(vic, 'REQ-CART-002'))
  await expect(row(vic, 'REQ-CART-002')).toContainText('at most 5 pieces')
  await expect(vic.locator('[data-parity-tick], [data-parity-act], [data-parity-change], [data-parity-delete], [data-parity-start]')).toHaveCount(0)
  await openShown(ben, team, parityUrl(team, '?level=rule'), row(ben, 'REQ-CART-002'))
  await expect(ben.locator('[data-parity-note-of="oldHidden"]')).toBeVisible()
  await expect(row(ben, 'REQ-CART-002')).toContainText('at most 7 pieces')
  await expect(ben.locator('[data-parity-list]')).not.toContainText('5 pieces')
  await expect(ben.locator('[data-parity-list]')).not.toContainText('a cart for 7 days')
  await expect(ben.locator('[data-parity-list]')).toContainText(en('specs.parity.hiddenText'))

  // an address with a plan that is gone, and one with an entry that never was
  await openShown(vic, team, parityUrl(team, '?plan=01a2273d-97a2-7000-9e62-918f72541cb0'), vic.locator('[data-parity-gone]'))
  team.people[VIC]!.consoleGuard.allow(/\/parity\/[0-9a-f-]{36}\/items\/01a2273d/)
  await openShown(vic, team, parityUrl(team, '?item=01a2273d-97a2-7000-9e62-918f72541cb0'), vic.locator('[data-parity-back-problem]'))
  await vic.locator('[data-parity-back-problem]').click()
  await expect(plan(vic)).toBeVisible()

  // switched off: it can be read, and the way in is gone
  await setFlag('specs.parity', '--deny-org', team.orgSlug)
  await openShown(ana, team, parityUrl(team), ana.locator('[data-parity-note-of="off"]'))
  await expect(ana.locator('[data-parity-tick], [data-parity-start], [data-parity-change], [data-parity-ask]')).toHaveCount(0)
  await setFlag('specs.parity', '--remove-deny-org', team.orgSlug)

  // an Owner deletes it, and the open page says so
  const owner = team.owner.page
  await openShown(ana, team, parityUrl(team), plan(ana))
  await openShown(owner, team, parityUrl(team), plan(owner))
  // every open page asks for what it shows again before it knows that the plan is gone
  for (const email of [ANA, BEN, CAL, VIC]) team.people[email]!.consoleGuard.allow(/\/parity\/[0-9a-f-]{36}/)
  await owner.locator('[data-parity-delete]').click()
  await owner.locator('[data-parity-delete-confirm]').click()
  await expect(owner.locator('[data-parity-none]')).toBeVisible()
  await expect(ana.locator('[data-parity-none]')).toBeVisible()
})

test('RPL-1: the plan as a Word file and a PDF, and without the old words for someone without a role on the old project', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }])
  const old = await createProject(team, { name: 'Alter Laden', key: OLD, visibility: 'private' })
  const shop = await createProject(team, { name: 'Neuer Laden', key: NEW, visibility: 'private' })
  for (const project of [old, shop]) await addProjectMember(team, project.id, ANA, 'editor')
  await addProjectMember(team, shop.id, BEN, 'viewer')
  await feature(team, old.id, 'Warenkorb', ['REQ-CART-002 The system shall take at most 5 pieces of an article.'])
  await feature(team, old.id, '**Order** by fax', ['REQ-FAX-001 The system shall print an order that comes by fax.'])
  const basket = await feature(team, shop.id, 'Basket', ['REQ-BASK-002 The system shall take at most 7 pieces of an article.'])
  await feature(team, shop.id, 'Wish lists', [])
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: shop.id }
  const made = await client.call('specs.parity.create', { params: at, body: { name: 'Alt nach neu', old: { projectId: old.id } } })
  const where = { ...at, planId: made.id }
  const items = async (query: Record<string, string>) => (await client.call('specs.parity.items', { params: where, query })).items
  const cart = (await items({})).find((i) => i.old?.name === 'Warenkorb')!
  const pair = (item: { id: string; version: number }, id: string) => client.call('specs.parity.pair', { params: { ...where, itemId: item.id }, body: { version: item.version, with: [id] } })
  await pair(cart, basket)
  const rules = await items({ parent: cart.id })
  const old5 = rules.find((i) => i.old?.ref === 'REQ-CART-002')!
  const { items: paired } = await pair(old5, rules.find((i) => i.old === null)!.new[0]!.ruleId!)
  await client.call('specs.parity.decide', { params: where, body: { items: [{ id: old5.id, version: paired.find((i) => i.id === old5.id)!.version }], decision: 'changed', reason: 'Most people bought twice.' } })

  const file = (page: Page) => page.locator('[data-document-file-button="parity"]')
  const start = (page: Page) => page.locator('[data-document-file-start]')
  const ana = team.people[ANA]!.page
  await openShown(ana, team, parityUrl(team), plan(ana))
  await file(ana).focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('dialog[open]')).toContainText(en('specs.docFiles.descriptionParity'))
  await expect(ana.locator('dialog[open] input[type="checkbox"]')).toHaveCount(0)
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the file dialog')
  await wide(ana)
  const word = await savedWord(ana, () => start(ana).click())
  expect(word.name).toMatch(/\.docx$/)
  for (const words of ['Alt nach neu', 'Alter Laden', 'Neuer Laden', 'Warenkorb', '**Order** by fax', 'at most 5 pieces', 'at most 7 pieces', 'Most people bought twice.', 'Wish lists', en('specs.parity.file.open.title')]) expect(word.text).toContain(words)

  await openShown(ana, team, parityUrl(team), plan(ana))
  await file(ana).click()
  await ana.locator('[data-document-file-format="pdf"]').check()
  const pdf = await savedPdf(ana, () => start(ana).click())
  expect(pdf.name).toMatch(/\.pdf$/)
  for (const words of ['Alt nach neu', 'at most 5 pieces', 'Most people bought twice.']) expect(pdf.pages.join(' ')).toContain(words)

  const ben = team.people[BEN]!.page
  await openShown(ben, team, parityUrl(team), plan(ben))
  await file(ben).click()
  const his = await savedWord(ben, () => start(ben).click())
  for (const words of ['Warenkorb', 'REQ-CART-002', 'at most 7 pieces', en('specs.parity.file.oldHidden', { name: 'Alter Laden' })]) expect(his.text).toContain(words)
  for (const words of ['at most 5 pieces', 'print an order']) expect(his.text).not.toContain(words)
})

// ── the agent ──────────────────────────────────────────────────────────────────────

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const chat = (page: Page) => drawer(page).locator('[data-agent-chat]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()

/** The organisation's shared AI connection to the scripted model (as specs-agent-chat.e2e.ts). */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

/** The model's steps with tool calls in this turn (after the person's last message). */
function stepInTurn(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string; tool_calls?: unknown[] }> })?.messages ?? []
  const lastUser = messages.map((m) => m?.role).lastIndexOf('user')
  return messages.slice(lastUser + 1).filter((m) => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0).length
}

test.describe('the agent proposes', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.skip(({ browserName }) => browserName !== 'chromium', 'the runs of the agent are tested in Chromium; the page itself in every browser')

  test('RPL-1.2: a run is stopped and goes on at the next folder in a new chat; 20 pairs are accepted by keyboard in one action and undone in one; accepted with the decisions, another limit is changed', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    // the turn the test expects next: what each call of the model does; past its last step the answer hangs until it is stopped
    let turn: Array<[tool: string, args: Record<string, unknown>]> = []
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    let hang = false
    const model = await scriptedModel((body) => {
      if (!JSON.stringify((body as { messages?: unknown })?.messages ?? []).includes('Alt nach neu')) return undefined
      const call = turn[stepInTurn(body)]
      if (!call) return hang ? { content: 'And now the next folder.', holdUntil: held } : { content: lastMessageRole(body) === 'tool' ? 'Ten features have a partner. Nothing is decided until you accept it.' : 'Nothing to do.' }
      const name = offeredToolName(body, new RegExp(`__${call[0]}$`))
      return name ? { toolCalls: [{ name, arguments: call[1] }] } : { content: `Not offered: ${call[0]}` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    team.people[ANA]!.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    const client = clientOf(team)
    const { orgId } = team
    const old = await createProject(team, { name: 'Alter Laden', key: OLD, visibility: 'private' })
    const shop = await createProject(team, { name: 'Neuer Laden', key: NEW, visibility: 'private' })
    for (const project of [old, shop]) await addProjectMember(team, project.id, ANA, 'editor')

    // two folders with nine features each on both sides; every third pair has another limit now
    const limit = (n: number, side: 'old' | 'new') => (side === 'new' && n % 3 === 0 ? n + 20 : n + 10)
    const build = async (projectId: string, side: 'old' | 'new') => {
      const folders = await Promise.all((side === 'old' ? ['Verkauf', 'Lager'] : ['Sales', 'Stock']).map((title) => feature(team, projectId, title, [])))
      const ids: string[][] = [[folders[0]!], [folders[1]!]]
      for (const [f, folder] of folders.entries()) {
        for (let n = 1; n <= 9; n++) ids[f]!.push(await feature(team, projectId, `${side === 'old' ? 'Alt' : 'New'} ${f + 1}${n}`, [`The system shall take at most ${limit(n, side)} pieces in this step.`], folder))
      }
      return ids
    }
    const [oldIds, newIds] = await Promise.all([build(old.id, 'old'), build(shop.id, 'new')])
    const parity = await client.call('specs.parity.create', { params: { orgId, projectId: shop.id }, body: { name: 'Alt nach neu', old: { projectId: old.id } } })
    const at = { orgId, projectId: shop.id, planId: parity.id }
    // the entries of the old side by their document: the tools name an old feature and an old rule by its entry
    const entries = async (level: 'feature' | 'rule') => new Map((await client.call('specs.parity.items', { params: at, query: { limit: 100, level } })).items.flatMap((i) => (i.old?.featureId ? [[i.old.featureId, i.id] as const] : [])))
    const [items, rules] = await Promise.all([entries('feature'), entries('rule')])
    const ruleOf = async (documentId: string) => (await client.call('specs.featureRules.list', { params: { orgId, documentId } })).items[0]!.id
    /** What the model says of a folder: it calls every rule the same, also those with another limit. */
    const proposals = async (f: number) =>
      Promise.all(oldIds[f]!.map(async (id, n) => ({
        item: items.get(id)!,
        with: [newIds[f]![n]!],
        note: n === 0 ? 'Both folders hold the same steps.' : 'Both limit the pieces of the same step.',
        rules: n === 0 ? [] : [{ old: rules.get(id)!, new: [await ruleOf(newIds[f]![n]!)], result: 'same' }],
      })))

    const ana = team.people[ANA]!.page
    const bar = ana.locator('[data-parity-agent]')
    await openShown(ana, team, parityUrl(team), plan(ana))
    await untilCounts(ana, '20 0 0 0 20')
    await expect(bar).toHaveAttribute('data-parity-agent', '20')

    // the button fills in the request and sends nothing
    turn = [['read_parity_folder', {}], ['propose_parity', { features: await proposals(0) }]]
    hang = true
    await ana.locator('[data-parity-ask]').focus()
    await ana.keyboard.press('Enter')
    await expect(chat(ana).locator('[data-chat-skill="parity"]')).toBeVisible({ timeout: 30_000 })
    await expect(chat(ana).locator('[data-chat-question]')).toHaveValue(en('specs.parity.agent.request', { name: 'Alt nach neu' }))
    await expect(chat(ana).locator('[data-chat-message]')).toHaveCount(0)
    await expectNoSeriousViolations(ana, { include: 'main' })
    await chat(ana).locator('[data-chat-send]').click()

    // the page behind the drawer follows; the run is stopped before the second folder
    await expect(bar).toHaveAttribute('data-parity-agent', '10', { timeout: 420_000 })
    await chat(ana).locator('[data-chat-cancel]').click()
    release()
    await expect(answer(ana)).not.toHaveAttribute('data-answer-status', /running|queued|starting/, { timeout: 60_000 })
    await ana.keyboard.press('Escape')
    await untilCounts(ana, '20 0 0 0 20')
    await expect(bar).toContainText(en('specs.parity.agent.looked_other', { formatted: '20', looked: '10' }))
    const nextFolder = await bar.getAttribute('data-parity-next-folder')
    expect(['Verkauf', 'Lager']).toContain(nextFolder)

    // a new chat goes on with the other folder
    turn = [['read_parity_folder', {}], ['propose_parity', { features: await proposals(1) }]]
    hang = false
    await expect(ana.locator('[data-parity-ask]')).toHaveText(en('specs.parity.agent.goOn'))
    await ana.locator('[data-parity-ask]').click()
    await expect(chat(ana).locator('[data-chat-question]')).toHaveValue(en('specs.parity.agent.requestOn', { name: 'Alt nach neu' }))
    await chat(ana).locator('[data-chat-send]').click()
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    await ana.keyboard.press('Escape')
    await expect(bar).toHaveAttribute('data-parity-agent', '0')
    await expect(ana.locator('[data-parity-ask]')).toHaveCount(0)
    await expect(bar.locator('[data-parity-proposed="20"]')).toBeVisible()

    // what led to a pair is on the entry: the sentence and the rules, with the limits that differ although the model called them the same
    await row(ana, 'Alt 13').locator('[data-parity-open]').first().click()
    await expect(entry(ana).locator('[data-parity-proposal-box="waiting"]')).toContainText('Both limit the pieces of the same step.')
    await expect(entry(ana).locator('[data-parity-result="different"]')).toHaveCount(1)
    await expect(entry(ana).locator('[data-parity-rules] mark')).toHaveText(['13', '23'])
    await ana.locator('[data-parity-back]').click()

    // 20 pairs accepted by keyboard, in one action with one undo
    await bar.locator('[data-parity-proposed]').focus()
    await ana.keyboard.press('Enter')
    await expect(ana.locator('[data-parity-total="20"]')).toBeVisible()
    await ana.locator('[data-parity-tick-all]').focus()
    await ana.keyboard.press('Space')
    await expect(ana.locator('[data-parity-bulk="20"]')).toBeVisible()
    await ana.keyboard.press('Tab')
    await expect(act(ana, 'accept')).toBeFocused()
    await ana.keyboard.press('Enter')
    await expect(done(ana)).toBeFocused()
    await expect(done(ana)).toContainText(en('specs.parity.done.accepted_other', { formatted: '20' }))
    await untilCounts(ana, '20 0 0 0 20')
    await expect(bar.locator('[data-parity-proposed]')).toHaveCount(0)
    await ana.keyboard.press('Tab')
    await expect(ana.locator('[data-parity-undo]')).toBeFocused()
    await ana.keyboard.press('Enter')
    await expect(bar.locator('[data-parity-proposed="20"]')).toBeVisible()
    await expect(ana.locator('[data-parity-total="20"]')).toBeVisible()

    // accepted with the decisions: the same limit is kept, another one changed, with the folders of only the same ones left to a person
    await ana.locator('[data-parity-tick-all]').check()
    await act(ana, 'acceptAndDecide').click()
    await expect(done(ana)).toContainText(en('specs.parity.done.acceptedAndDecided_other', { formatted: '20' }))
    const now = await client.call('specs.parity.get', { params: at })
    expect({ kept: now.rules.kept, changed: now.rules.changed, open: now.rules.open }).toEqual({ kept: 12, changed: 6, open: 0 })
    expect(now.features.changed).toBe(6)
    await untilCounts(ana, `20 ${now.features.kept} 6 0 ${now.features.open}`)
    await ana.locator('[data-parity-show]').selectOption('changed')
    await expect(ana.locator('[data-parity-total="6"]')).toBeVisible()
    await fits(ana, 'the filtered list')
  })
})
