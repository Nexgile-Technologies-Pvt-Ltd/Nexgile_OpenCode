/**
 * RPO-1: code links in a project with several repositories, on the local stack: the account's copies of `billing-demo`
 * (the project's first repository, so its documents' own) and `shop-demo`, which both hold `src/accounts/accounts.ts`.
 *
 * - With one repository the picker asks for no repository and inserts the relative link it always did. With the second
 *   one connected it asks **Repository**, the document's own chosen: a path of the own one goes in as before, a path of
 *   the other one as `#[[file:<owner>/shop-demo//<path>]]` at the cursor, or in brackets after the selected text. The
 *   Links tab names the repository of each link and that repository's own check, the editor marks them, and a link into
 *   a repository the project does not connect says so. axe finds nothing serious; nothing scrolls sideways at 320 px.
 * - Code coverage counts each repository with its own links. A push that moves a file in the second repository leads to
 *   a suggestion that names the same repository, which a person accepts.
 * - Links written before the second repository was connected: the Design page counts the ones that are missing in the
 *   document's own repository. A Viewer reads the note without a button, a Commenter presses it by keyboard:
 *   the ones found in exactly one other repository are suggestions, the rest is counted. With `specs.repo_sync` off the
 *   note is gone. A disconnected repository leaves its links readable and "Not connected to this project".
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { caretAtEndOf, editorContent, seedDocument, selectText, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const COMMENTER = 'commenter@links.test'
const VIEWER = 'viewer@links.test'

const SHOP = join(import.meta.dirname, '../../../../infra/dev/fixtures/shop-demo')
/** The shop's files, as a push that replaces the whole tree needs them. */
const shopFiles = (): Record<string, string> =>
  Object.fromEntries(
    readdirSync(SHOP, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .map((file) => [relative(SHOP, file).split(sep).join('/'), readFileSync(file, 'utf8')]),
  )

const designPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/design`
const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const picker = (page: Page) => page.locator('[data-link-picker]')
const choice = (page: Page) => page.locator('[data-link-picker-repository]')
const query = (page: Page) => page.locator('[data-link-picker-query]')
const linksPanel = (page: Page) => page.locator('[data-links-panel]')
const badge = (page: Page, kind: string) => editorContent(page).locator(`[data-link-badge="${kind}"]`)
const note = (page: Page) => page.locator('[data-missing-here]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

type Fake = {
  installApp(org: SpecsTeam['org'], o: { repositories: string[] }): Promise<{ repositories: Array<{ id: string; fullName: string }> }>
}

/** A project with the first repository connected; `connectShop` connects the second. Each connection's id is answered. */
async function setUp(team: SpecsTeam, fake: Fake, key: string) {
  const installed = await fake.installApp(team.org, { repositories: ['billing-demo', 'shop-demo'] })
  const billing = installed.repositories.find((r) => r.fullName.endsWith('/billing-demo'))!
  const shop = installed.repositories.find((r) => r.fullName.endsWith('/shop-demo'))!
  const project = await createProject(team, { name: `Links ${key}`, key, visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  const connect = (gitRepositoryId: string) => clientOf(team).call('specs.repositories.connect', { params, body: { gitRepositoryId } })
  return { project, params, billing, shop, own: (await connect(billing.id)).id, connectShop: async () => (await connect(shop.id)).id }
}

async function designDoc(team: SpecsTeam, projectId: string, name: string, title: string, markdown: string) {
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name, title, scope: 'service' } })
  await seedDocument(team, doc.id, markdown)
  return doc
}

/** The picker by keyboard: `text` typed, `path` offered first, Enter. */
async function pick(page: Page, text: string, path: string): Promise<void> {
  await query(page).fill(text)
  await expect(page.locator('[data-link-picker-choice]').first()).toHaveAttribute('data-link-picker-choice', path)
  await query(page).press('Enter')
  await expect(picker(page)).toHaveCount(0)
  // the editor has the caret back: what is typed next goes there
  await expect(editorContent(page)).toBeFocused()
}

test('the picker: one repository as before; with two, a path of the second goes in with its name; the Links tab, the marks and coverage; a file moved by a push', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const { params, shop, connectShop, billing, project, own } = await setUp(team, fakeGithub, 'LR')
  const doc = await designDoc(team, project.id, 'shop', 'Shop', '# Shop\n\n## Code\n\nThe own one:\n\nThe cart holds the lines.\n\nThe other one:\n')
  await openShown(page, team, `${designPage(team, 'LR')}/shop`, ready(page))

  // one repository: no choice, and the relative link from the document's own file
  await caretAtEndOf(page, 'The own one:')
  await page.keyboard.type(' ')
  await page.keyboard.press('Control+Alt+k')
  await expect(query(page)).toBeFocused()
  await expect(choice(page)).toHaveCount(0)
  await expect(picker(page).getByText(en('specs.designDocs.picker.repository'), { exact: true })).toHaveCount(0)
  await picker(page).screenshot({ path: test.info().outputPath('picker-one.png') })
  await pick(page, 'invoice', 'src/billing/invoice.ts')
  await untilStored(team, doc.id, (md) => md.includes('The own one: [invoice.ts](../../src/billing/invoice.ts)'), 'the relative link')

  // the second repository connected: the picker asks, the document's own one first and chosen
  const second = await connectShop()
  await reloadShown(page, team, ready(page))
  await caretAtEndOf(page, 'The other one:')
  await page.keyboard.type(' ')
  await page.keyboard.press('Control+Alt+k')
  await expect(query(page)).toBeFocused()
  await expect(choice(page)).toHaveValue(own)
  await expect(choice(page).locator('option')).toHaveText([en('specs.designDocs.picker.ownRepository').replace('{{repository}}', billing.fullName), shop.fullName])
  // a path both hold, from the second repository, by keyboard alone
  await page.keyboard.press('Shift+Tab')
  await expect(choice(page)).toBeFocused()
  await choice(page).selectOption(second)
  await page.keyboard.press('Tab')
  await expect(query(page)).toBeFocused()
  await query(page).fill('accounts.ts')
  await expect(page.locator('[data-link-picker-choice="src/accounts/accounts.ts"]')).toBeVisible()
  await expectNoSeriousViolations(page, { include: '[data-link-picker]' })
  await picker(page).screenshot({ path: test.info().outputPath('picker-two.png') })
  await pick(page, 'accounts.ts', 'src/accounts/accounts.ts')
  const named = `#[[file:${shop.fullName}//src/accounts/accounts.ts]]`
  await untilStored(team, doc.id, (md) => md.includes(`The other one: ${named}`), 'the reference that names the shop')
  // after a selection: the text stays, the reference in brackets after it
  await selectText(page, 'The cart')
  await page.keyboard.press('Control+Alt+k')
  await choice(page).selectOption(second)
  await pick(page, 'cart', 'src/checkout/cart.ts')
  await untilStored(team, doc.id, (md) => md.includes(`The cart (#[[file:${shop.fullName}//src/checkout/cart.ts]]) holds the lines.`), 'the reference after the selection')
  // the own repository keeps the relative form with two
  await caretAtEndOf(page, 'holds the lines.')
  await page.keyboard.type(' Charged in ')
  await page.keyboard.press('Control+Alt+k')
  await expect(choice(page)).toHaveValue(own)
  await pick(page, 'charges', 'src/billing/charges.ts')
  await page.keyboard.type(', not #[[file:acme-dev/nowhere//src/a.ts]].')
  await untilStored(team, doc.id, (md) => md.includes('Charged in [charges.ts](../../src/billing/charges.ts), not #[[file:acme-dev/nowhere//src/a.ts]].'), 'the own link and a repository that is not connected')

  // the Links tab: each link with its repository, the shop's own check, and the one that is not connected
  await openPanel(page, 'design-docs.links')
  const links = linksPanel(page)
  await expect(links.locator('[data-link-row]')).toHaveCount(5, { timeout: 30_000 })
  await links.locator('[data-link-check-again]').click()
  await expect(links.locator('[data-link-row="ok"]')).toHaveCount(4, { timeout: 90_000 })
  await expect(links.locator('[data-link-check="checked"]')).toBeVisible()
  await expect(links.locator(`[data-link-check-repository="${shop.fullName}"]`)).toHaveAttribute('data-link-check-state', 'checked')
  for (const path of ['src/accounts/accounts.ts', 'src/checkout/cart.ts']) await expect(links.locator('[data-link-row="ok"]').filter({ hasText: path })).toContainText(new RegExp(`${shop.fullName}: Found at [0-9a-f]{7}`))
  await expect(links.locator('[data-link-row="ok"]').filter({ hasText: 'invoice.ts' })).not.toContainText(shop.fullName)
  await expect(links.locator('[data-link-row]').filter({ hasText: 'acme-dev/nowhere' })).toContainText(en('specs.designDocs.status.notConnected'))
  await expect(badge(page, 'ok')).toHaveCount(4)
  await expect(badge(page, 'notConnected')).toHaveText(en('specs.designDocs.status.notConnected'))
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('links-two-repositories.png') })

  // coverage counts each repository with its own links
  const coverage = async () => (await clientOf(team).call('specs.designDocs.coverage', { params })).repositories.map((r) => [r.fullName, r.covered])
  await expect.poll(coverage, { timeout: 30_000 }).toEqual([[billing.fullName, 2], [shop.fullName, 2]])
  await openShown(page, team, `${designPage(team, 'LR')}?view=text`, page.locator('[data-code-coverage]'))
  await expect(page.locator(`[data-coverage-repo="${shop.fullName}"] [data-coverage-summary]`)).toHaveAttribute('data-coverage-summary', /^2\/\d+\/1$/)
  // both files exist where their links point, so there is nothing to look for elsewhere
  await expect(note(page)).toHaveCount(0)

  // a push moves the shop's cart: the suggestion names the shop again, and accepted the link is found
  await openShown(page, team, `${designPage(team, 'LR')}/shop`, ready(page))
  const { 'src/checkout/cart.ts': cart, ...rest } = shopFiles()
  const moved = await fakeGithub.pushCommit(shop.fullName, { ...rest, 'src/checkout/basket.ts': cart! }, 'Rename the cart', { replace: true })
  expect((await fakeGithub.sendWebhook('push', undefined, { repo: shop.fullName })).status).toBeLessThan(300)
  await openPanel(page, 'suggestions')
  const pending = page.locator('[data-suggestions-pending] > li')
  await expect(pending).toHaveCount(1, { timeout: 120_000 })
  await expect(pending.first()).toContainText(`${shop.fullName}//src/checkout/basket.ts`)
  await pending.first().locator('[data-suggestion-accept]').click()
  await untilStored(team, doc.id, (md) => md.includes(`The cart (#[[file:${shop.fullName}//src/checkout/basket.ts]]) holds the lines.`), 'the moved file')
  await openPanel(page, 'design-docs.links')
  await expect(links.locator('[data-link-row="ok"]').filter({ hasText: 'src/checkout/basket.ts' })).toHaveCount(1, { timeout: 120_000 })
  await expect(links.locator(`[data-link-check-repository="${shop.fullName}"]`)).toContainText(moved.slice(0, 7))

  // 320 px: the picker with its choice fits, and nothing scrolls sideways
  await page.setViewportSize({ width: 320, height: 720 })
  await reloadShown(page, team, ready(page))
  await caretAtEndOf(page, 'holds the lines.')
  await page.keyboard.press('Control+Alt+k')
  await expect(choice(page)).toBeVisible()
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  const box = (await choice(page).boundingBox())!
  expect(box.x >= 0 && box.x + box.width <= 320).toBe(true)
  await page.screenshot({ path: test.info().outputPath('picker-320.png') })
  await page.keyboard.press('Escape')
  await expect(picker(page)).toHaveCount(0)

  // disconnected: the links stay as they are written, each with the reason
  await page.setViewportSize({ width: 1280, height: 800 })
  await clientOf(team).call('specs.repositories.disconnect', { params: { ...params, repositoryId: second } })
  await reloadShown(page, team, ready(page))
  await expect(editorContent(page)).toContainText(named)
  await expect(badge(page, 'notConnected')).toHaveCount(3, { timeout: 60_000 })
  await expect(badge(page, 'ok')).toHaveCount(2)
})

test('the picker opened while the document\'s links are still read: what is typed is searched once they are there; read again after a failure; without a repository it says so', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/\/documents\/[^/]+\/links/)
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { project, params, own } = await setUp(team, fakeGithub, 'LS')
  const doc = await designDoc(team, project.id, 'shop', 'Shop', '# Shop\n\n## Code\n\nThe first one:\n\nThe second one:\n\nThe third one:\n')
  /** The answers with the document's links: held until `go`, or refused. */
  let answers: 'held' | 'refused' | 'given' = 'held'
  let go = () => {}
  let held = new Promise<void>((resolve) => (go = resolve))
  await page.route(`**/api/v1/orgs/*/documents/${doc.id}/links`, async (route) => {
    if (answers === 'refused') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'busy' } }) })
    if (answers === 'held') await held
    await route.fallback().catch(() => {})
  })
  const status = picker(page).locator('[data-link-picker-status]')
  const none = picker(page).locator('[data-link-picker-no-repository]')
  const open = async (line: string) => {
    await caretAtEndOf(page, line)
    await page.keyboard.type(' ')
    await page.keyboard.press('Control+Alt+k')
    await expect(query(page)).toBeFocused()
    await expect(none).toHaveCount(0)
    await page.keyboard.type('invoice')
  }

  await openShown(page, team, `${designPage(team, 'LS')}/shop`, ready(page))
  await open('The first one:')
  await expect(picker(page).locator('[data-link-picker-results="loading"]')).toHaveCount(1)
  await page.keyboard.press('Enter')
  answers = 'given'
  go()
  // Enter came first: the first of the results, as the relative link that needs the document's own file
  await expect(picker(page)).toHaveCount(0)
  await untilStored(team, doc.id, (md) => md.includes('The first one: [invoice.ts](../../src/billing/invoice.ts)'), 'the link typed before the repository was known')

  answers = 'refused'
  await reloadShown(page, team, ready(page))
  await open('The second one:')
  await expect(status).toHaveText(en('specs.designDocs.picker.failed'))
  answers = 'given'
  await page.keyboard.press('Escape')
  await expect(picker(page)).toHaveCount(0)
  await page.keyboard.press('Control+Alt+k')
  await pick(page, 'invoice', 'src/billing/invoice.ts')
  await untilStored(team, doc.id, (md) => md.includes('The second one: [invoice.ts](../../src/billing/invoice.ts)'), 'the link after the failure')

  // no repository: the box goes with the answer, and the keyboard stays in the dialog
  await clientOf(team).call('specs.repositories.disconnect', { params: { ...params, repositoryId: own } })
  held = new Promise<void>((resolve) => (go = resolve))
  answers = 'held'
  await reloadShown(page, team, ready(page))
  await open('The third one:')
  go()
  await expect(none).toBeVisible()
  await expect(picker(page).getByRole('button')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(picker(page)).toHaveCount(0)
  await expect(editorContent(page)).toBeFocused()
})

test('links that are missing here: the Design page counts them; a Viewer reads the note; pressed by keyboard, the ones in the other repository are suggestions; the switch; 320 px', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { params, shop, connectShop, project } = await setUp(team, fakeGithub, 'LE')
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  const text = '# Shop\n\n## Code\n\nThe cart is #[[file:src/checkout/cart.ts]].\n\nNothing is linked here.\n\nIt lists [the products](/src/catalog/products.ts); accounts: #[[file:src/accounts/accounts.ts]]. Gone: #[[file:src/gone.ts]].\n\nDone.\n'
  const doc = await designDoc(team, project.id, 'shop', 'Shop', text)
  // stored with its links once someone edits it
  await openShown(page, team, `${designPage(team, 'LE')}/shop`, ready(page))
  await caretAtEndOf(page, 'Done.')
  await page.keyboard.type(' Checked.')
  await untilStored(team, doc.id, (md) => md.includes('Done. Checked.'), 'the edit')
  await expect(badge(page, 'notOnMain')).toHaveCount(3, { timeout: 90_000 })

  // one repository: nowhere else to look, so no note
  await openShown(page, team, `${designPage(team, 'LE')}?view=text`, page.locator('[data-design-doc="shop"]'))
  await expect(page.locator('[data-code-coverage] [data-coverage-summary]')).toBeVisible()
  await expect(note(page)).toHaveCount(0)

  await connectShop()
  await reloadShown(page, team, note(page))
  await expect(note(page)).toHaveAttribute('data-missing-here', '3/1')
  const check = note(page).locator('[data-missing-here-check]')
  await expect(check).toHaveText(en('specs.designDocs.elsewhere.check'))
  await expectNoSeriousViolations(page)

  // a Viewer reads the note and has no button
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, `${designPage(team, 'LE')}?view=text`, note(viewer))
  await expect(note(viewer)).toHaveAttribute('data-missing-here', '3/1')
  await expect(note(viewer).getByRole('button')).toHaveCount(0)
  await note(viewer).screenshot({ path: test.info().outputPath('missing-here-viewer.png') })

  // the kill switch: no note, and it is back with the switch
  await setFlag('specs.repo_sync', '--deny-org', team.orgSlug)
  try {
    await expect
      .poll(async () => {
        await reloadShown(page, team, page.locator('[data-design-doc="shop"]'))
        return await note(page).count()
      }, { timeout: 60_000, intervals: [2_000] })
      .toBe(0)
  } finally {
    await setFlag('specs.repo_sync', '--remove-deny-org', team.orgSlug)
  }

  // a Commenter of the project at 320 px, by keyboard: two suggestions, one path in no repository
  const commenter = team.people[COMMENTER]!.page
  await commenter.setViewportSize({ width: 320, height: 720 })
  await expect
    .poll(async () => {
      await openShown(commenter, team, `${designPage(team, 'LE')}?view=text`, commenter.locator('[data-design-doc="shop"]'))
      return await note(commenter).count()
    }, { timeout: 60_000, intervals: [2_000] })
    .toBe(1)
  expect(await sideways(commenter)).toBeLessThanOrEqual(0)
  const press = note(commenter).locator('[data-missing-here-check]')
  await press.focus()
  await commenter.keyboard.press('Enter')
  const answer = note(commenter).locator('[data-missing-here-answer]')
  await expect(answer.locator('[data-missing-here-line="suggested"]')).toHaveText(en('specs.designDocs.elsewhere.suggested_other').replace('{{count}}', '2').replace('{{documents}}', '1'), { timeout: 60_000 })
  await expect(answer.locator('[data-missing-here-line="nowhere"]')).toHaveText(en('specs.designDocs.elsewhere.nowhere_one').replace('{{count}}', '1'))
  await expectNoSeriousViolations(commenter)
  expect(await sideways(commenter)).toBeLessThanOrEqual(0)
  await note(commenter).screenshot({ path: test.info().outputPath('missing-here-320.png') })
  // nothing to check while they wait for a review: the button is gone, and the keyboard goes on from the answer
  await expect(press).toHaveCount(0)
  await expect(answer).toBeFocused()

  // the document: both accepted, the links name the shop and are found; the one that is nowhere stays missing
  await openShown(page, team, `${designPage(team, 'LE')}/shop`, ready(page))
  await openPanel(page, 'suggestions')
  const pending = page.locator('[data-suggestions-pending] > li')
  await expect(pending).toHaveCount(2)
  await pending.first().screenshot({ path: test.info().outputPath('elsewhere-suggestion.png') })
  for (const left of [1, 0]) {
    await pending.first().locator('[data-suggestion-accept]').click()
    await expect(pending).toHaveCount(left)
  }
  const stored = await untilStored(team, doc.id, (md) => md.includes(`The cart is #[[file:${shop.fullName}//src/checkout/cart.ts]].`) && md.includes(`the products (#[[file:${shop.fullName}//src/catalog/products.ts]])`), 'the accepted links')
  expect(stored).toContain('accounts: #[[file:src/accounts/accounts.ts]]. Gone: #[[file:src/gone.ts]].')
  await expect(badge(page, 'ok')).toHaveCount(3, { timeout: 90_000 })
  await expect(badge(page, 'notOnMain')).toHaveCount(1)
  // the count is what is left
  await expect.poll(async () => (await clientOf(team).call('specs.designDocs.list', { params })).missingHere?.links, { timeout: 60_000 }).toBe(1)
})
