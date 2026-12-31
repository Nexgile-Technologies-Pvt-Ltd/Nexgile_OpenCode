/**
 * WHL-7 (#2250): a new product in one go, in the browser on the local stack, with scripted agents that use the real tools (needs runner containers).
 *
 * - **The whole way** by keyboard and mouse: a brief and the minutes of a meeting; Get started offers "All features in one go" and leads to the page;
 *   what will be read; the tree with who asks for each feature, an idea that is left out in one step and a question whose answer is taken;
 *   one approval; the page of the run, with the pages of the product before everything else and no word of code; its pages taken over; and each
 *   feature with its requirements and a proposed design (DGN-3), the later one with its purpose alone.
 * - A second person follows without a reload, and a reader is offered nothing. axe in light and dark, and 320 px.
 * - **With the switch off** a project without a repository has no such way, and Get started offers it to nobody.
 *
 * What an answer is told, may do and is refused is tested on PostgreSQL (`platform-api/src/specs/recovery/__tests__/new-branches.integration.ts`, `reading.integration.ts`).
 */
import type { Page } from '@playwright/test'
import { BRIEF, MINUTES } from '../../../platform-api/src/specs/recovery/__tests__/invoices.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { shareConnection } from './support/chat-turns.ts'
import { uploadFile } from './support/meeting.ts'
import { IN_ONE_GO, newProductModel, type NewProductScript } from './support/new-product.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const KEY = 'INV'
const PRODUCT_PAGES = ['constraints', 'measures', 'problem', 'users']
const LATER = 'Export for the tax adviser'
const FEATURES = ['Approving an invoice', LATER, 'Handling invoices', 'Keeping the suppliers', 'Naming a deputy', 'Receiving an invoice']
const DESIGNED = FEATURES.filter((title) => title !== LATER)

const card = (page: Page) => page.locator('[data-agent-drawer] [data-chat-questions]').last()
const answer = (page: Page) => page.locator('[data-agent-drawer] [data-chat-message="agent"]').last()
const tree = (page: Page) => page.locator('[data-product-tree]')
const row = (page: Page, code: string) => page.locator(`[data-tree-code="${code}"]`)
const board = (page: Page) => page.locator('[data-writing-board]')
const step = (page: Page, name: string) => page.locator(`[data-work-step="${name}"]`)

async function fits(page: Page, what: string): Promise<void> {
  const was = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize(was)
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page, { include: 'main' })
  }
}

test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

test('WHL-7: from the brief through one approval to every page of a product that nobody built', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(900_000)
  consoleGuard.allow(/ERR_NETWORK_CHANGED/)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  for (const person of Object.values(team.people)) person.consoleGuard.allow(/ERR_NETWORK_CHANGED/)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  let open!: () => void
  const script: NewProductScript = { gate: new Promise<void>((resolve) => (open = resolve)), asked: [], refused: [] }
  await shareConnection(team, await newProductModel(scriptedModel, KEY, script))
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Invoices', key: KEY, description: 'A list of suppliers, and invoices that need an approval.' })
  for (const [who, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(team, project.id, who, role)
  const params = { orgId: team.orgId, projectId: project.id }
  for (const [name, text] of [['Brief.md', BRIEF], ['Minutes.md', MINUTES]] as const) await uploadFile({ team, params }, name, Buffer.from(text), 'text/markdown')
  const [owner, eddie, victor] = [team.owner.page, team.people[EDDIE]!.page, team.people[VICTOR]!.page]
  const home = `${specsPaths.project(team.orgSlug, KEY)}/recovery`

  await test.step('Get started offers it first and leads to its page', async () => {
    await openShown(owner, team, specsPaths.project(team.orgSlug, KEY), owner.locator('[data-get-started]'))
    await owner.locator('[data-get-started]').click()
    await expect(card(owner)).toBeVisible({ timeout: 180_000 })
    const first = card(owner).locator('[data-question-option]').first()
    await expect(first).toContainText(IN_ONE_GO)
    await first.locator('input').check()
    await card(owner).locator('[data-questions-submit]').click()
    const link = answer(owner).getByRole('link', { name: 'Make the tree of the product' })
    await expect(link).toBeVisible({ timeout: 120_000 })
    await link.click()
    // the description, both files, and what was just answered
    await expect(owner.locator('[data-new-product-read="4"]')).toBeVisible({ timeout: 30_000 })
  })

  await test.step('what will be read, and the tree', async () => {
    await expect(owner.locator('[data-new-product-read]')).toContainText('Minutes.md')
    await expectNoSeriousViolations(owner, { include: 'dialog[open]' })
    await owner.locator('dialog[open] input[id]').first().fill('20')
    await owner.keyboard.press('Enter')
    await expect(tree(owner)).toBeVisible({ timeout: 180_000 })
    await openShown(eddie, team, home, tree(eddie))
    await openShown(victor, team, home, tree(victor))
    await expect(row(owner, 'EXP')).toContainText('Later')
    await expect(owner.locator('[data-tree-ideas="1"]')).toBeVisible()
    await expect(owner.locator('[data-tree-will="product"]')).toHaveText('4')
    // a design for each feature of the first release, which is a proposal
    await expect(owner.locator('[data-tree-will="designs"]')).toHaveText('6')
    await expect(owner.locator('[data-tree-todo="design"]')).toContainText('A proposed design for each feature')
    // the name of a feature can be read beside its marks, however narrow the tree is: whole, or a good part of it
    const was = owner.viewportSize()!
    for (const width of [900, 1024, 1180, 1280, 1440]) {
      await owner.setViewportSize({ width, height: was.height })
      const cut = () => owner.locator('[data-tree-name]').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().width < Math.min(one.scrollWidth, 100)).map((one) => one.textContent))
      await expect.poll(cut, { message: `names that nobody can read at ${width} pixels` }).toEqual([])
    }
    await owner.setViewportSize(was)
    await inBothThemes(owner)
    await fits(owner, 'the tree')
    // nobody asked for it: one step leaves it out, and the others see that at once
    await owner.locator('[data-tree-leave-ideas]').press('Enter')
    for (const page of [owner, eddie, victor]) await expect(row(page, 'LOG')).toHaveCount(0)
    await expect(victor.locator('[data-tree-approve], [data-tree-change], [data-tree-question]')).toHaveCount(0)
  })

  await test.step('one approval; the pages of the product come first', async () => {
    await expect(owner.locator('[data-tree-approve]')).not.toHaveAttribute('aria-disabled', 'true')
    await owner.locator('[data-tree-approve]').press('Enter')
    for (const page of [owner, eddie, victor]) await expect(board(page)).toBeVisible({ timeout: 60_000 })
    await expect(step(owner, 'overview')).toHaveAttribute('data-work-step-state', 'now', { timeout: 30_000 })
    await expect(step(owner, 'features')).toHaveAttribute('data-work-step-state', 'open')
    await expect(owner.locator('[data-work-helper-state="running"]').first()).toContainText(/Writing|Reading|Putting together|Getting ready/, { timeout: 120_000 })
    await expect(board(owner)).not.toContainText(/\bcode\b/)
    await expect(victor.locator('[data-work-press], [data-recovery-press]')).toHaveCount(0)
    await inBothThemes(owner)
    await fits(owner, 'the page of the run')
    await expect.poll(() => script.asked.length, { timeout: 60_000 }).toBe(1)
    open()
    await expect(owner.locator('[data-recovery-run-state="done"]').or(owner.locator('[data-report-lines], [data-recovery-report]')).first()).toBeVisible({ timeout: 480_000 })
  })
  expect(script.refused).toEqual([])
  // who the product is for is known before anybody writes a feature
  expect(script.asked[0]).toHaveLength(4)
  expect(script.asked.slice(1).flat().toSorted()).toEqual(FEATURES)

  await test.step('all pages are read and taken over, one after another', async () => {
    const run = (await client.call('specs.recovery.list', { params })).items[0]!
    expect(run).toMatchObject({ state: 'done', isNew: true })
    await owner.goto(`${specsPaths.project(team.orgSlug, KEY)}/take-over?run=${run.id}`)
    await owner.locator('[data-take-over-read]').click()
    const accept = owner.locator('[data-page-accept]')
    for (let left = PRODUCT_PAGES.length + FEATURES.length + DESIGNED.length; left > 0; left--) {
      await expect(accept).toBeEnabled({ timeout: 30_000 })
      const title = await owner.locator('[data-page-open] > header h2').innerText()
      const page = await owner.locator('[data-page-open]').getAttribute('data-page-open')
      await accept.click()
      await expect(owner.locator('[data-take-over-said="taken"]')).toContainText(title, { timeout: 60_000 })
      // a design has the title of its feature in its own, so the words alone do not say that the next page is open
      await expect(owner.locator(`[data-page-open="${page}"][data-page-state="waits"]`)).toHaveCount(0)
    }
  })

  await test.step('each feature has its requirements, the later one its purpose, and the product its pages', async () => {
    const features = (await client.call('specs.features.tree', { params })).items
    const texts = new Map(await Promise.all(features.map(async (f) => [f.title, await storedMarkdown(team, f.id)] as const)))
    expect([...texts.keys()].toSorted()).toEqual(FEATURES)
    for (const [title, text] of texts) expect([title, text.includes('### REQ-')]).toEqual([title, title !== LATER])
    expect(texts.get(LATER)).toContain('This comes after the first release.')
    const pages = (await client.call('specs.projectDocs.list', { params, query: {} })).items.filter((d) => d.kind === 'product')
    expect(pages.map((d) => d.name).toSorted()).toEqual(PRODUCT_PAGES)
    const designs = (await client.call('specs.designDocs.list', { params, query: {} })).items
    expect(designs.map((d) => d.title).toSorted()).toEqual(DESIGNED.map((title) => `${title} design`))
    // the project had none of them before, so each was proposed whole, and nothing is left to decide
    const waiting = (await client.call('specs.suggestions.pendingDocuments', { params })).documents
    expect(waiting).toEqual([])
  })
})

test('WHL-7: without the switch a project without a repository has no such way', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Invoices', key: KEY, description: 'A list of suppliers, and invoices that need an approval.' })
  const page = team.owner.page
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/recovery?plan=new`, page.locator('main h1, main h2').first())
  await expect(page.locator('[data-new-product-read], [data-settings-dialog="recovery-new-product"]')).toHaveCount(0)
})
