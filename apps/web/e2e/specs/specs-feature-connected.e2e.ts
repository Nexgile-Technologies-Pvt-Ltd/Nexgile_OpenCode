/**
 * DOC-6, the Connected tab of a feature document, in the web app on the local stack (a fresh organisation per test,
 * SPC-16's `specsTeam`).
 *
 * The story's criteria: the Checkout feature's Connected tab lists its two specs (open first), their designs, their
 * eight work items with status, its code links (stored once the feature is edited) and the system design it links to;
 * Search's spec and item are not there. Each row opens its item. A Viewer reads the same tab; an organisation member
 * with no role on the private project gets neither the feature nor the tab (the API answers 404), and the tab is not
 * offered on a feature shared with someone. A work item's new status reaches the open tab without a reload. **Show as a
 * graph** draws the same items (nothing of it can run) and the list stays under it; by keyboard; axe with the graph
 * open; 320 px. **Connections** (LNK-2) beside the text holds the same things. The groups and rights in full (test cases
 * while the Tests module is off, themes, another organisation, deleted items) are tested in platform-api
 * (`feature-connected.integration.ts`).
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { isNewPage, openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const MIA = 'member@acme.test'

const featurePage = (team: SpecsTeam, key: string, name: string) => `${specsPaths.project(team.orgSlug, key)}/features/${name}`
const tab = (page: Page) => page.locator('[data-side-panel-tab="feature-connected"]')
const panel = (page: Page) => page.locator('[data-feature-connected]')
const group = (page: Page, name: string) => page.locator(`[data-connected-group="${name}"]`)

async function openFeature(page: Page, team: SpecsTeam, key: string, name: string): Promise<void> {
  await page.goto(featurePage(team, key, name))
  await expect(page.locator(`[data-project-doc="${name}"]`)).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

/** What of the drawing could run: script or foreignObject elements, event attributes, `javascript:`/`data:` addresses. */
async function runnable(drawing: Locator): Promise<string[]> {
  return await drawing.evaluate((root) => {
    const found: string[] = []
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (/^(script|foreignobject|iframe|object|embed)$/i.test(el.localName)) found.push(`<${el.localName}>`)
      for (const a of el.attributes) {
        if (/^on/i.test(a.name)) found.push(`${el.localName}[${a.name}]`)
        if (/(^|:)href$|^src$/i.test(a.name) && /^\s*(javascript|data):/i.test(a.value)) found.push(`${el.localName}[${a.name}=${a.value}]`)
      }
    }
    return found
  })
}

const STATUSES = ['done', 'in_progress', 'backlog', 'blocked', 'canceled', 'in_review', 'ready'] as const

test('DOC-6: the Checkout feature’s Connected tab lists its two specs, their designs, their eight work items with status, its code links and system design; a Viewer reads it, someone with no role does not; the graph', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
    { email: MIA, orgRole: 'editor' },
  ])
  const project = await createProject(team, { name: 'Shop', key: 'CONN', visibility: 'private' })
  for (const [email, role] of [[EDITOR, 'editor'], [VIEWER, 'viewer']] as const) await addProjectMember(team, project.id, email, role)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const mia = team.people[MIA]!.page
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  const make = (name: string, title: string) => client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name, title } })
  const checkout = await make('checkout', 'Checkout 🛒')
  const search = await make('search', 'Search')
  // two specs of Checkout: Pay by card (its design and seven items) and Saved cards (Quick Spec, one item, finished)
  const pay = await client.call('specs.specs.create', { params: at, body: { name: 'Pay by card', type: 'feature', features: [checkout.id] } })
  const saved = await client.call('specs.specs.create', { params: at, body: { name: 'Saved cards', type: 'feature', flow: 'quick', features: [checkout.id] } })
  const other = await client.call('specs.specs.create', { params: at, body: { name: 'Search box', type: 'feature', features: [search.id] } })
  const items: Array<{ key: string; version: number }> = []
  for (const [i, status] of STATUSES.entries()) {
    const made = await client.call('specs.workItems.create', { params: at, body: { title: `Pay step ${i + 1}`, specId: pay.id, status: status === 'canceled' ? 'backlog' : status, ...(status === 'blocked' ? { blockedReason: 'Waiting on the bank' } : {}) } })
    if (status === 'canceled') items.push(await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: made.key }, body: { version: made.version, status: 'canceled' } }))
    else items.push(made)
  }
  items.push(await client.call('specs.workItems.create', { params: at, body: { title: 'Store the card token', specId: saved.id, status: 'done' } }))
  await client.call('specs.workItems.create', { params: at, body: { title: 'Search index', specId: other.id, status: 'ready' } })
  // the system design it links to, and its code links (stored after the feature's next revision)
  await client.call('specs.projectDocs.create', { params: at, body: { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' } })
  await seedDocument(team, checkout.id, '# Checkout\n\nCharges through [billing](../steering/design-billing.md). Code: [cart.ts](../../src/cart.ts#L10-L20) and [pay.ts](../../src/pay.ts).\n')

  // the Editor opens Checkout and writes a word: its links are stored
  await openFeature(editor, team, 'CONN', 'checkout')
  await editorContent(editor).focus()
  await editor.keyboard.press('Control+End')
  await editor.keyboard.type(' Done.')
  await expect.poll(async () => (await client.call('specs.features.connected', { params: { orgId: team.orgId, documentId: checkout.id } })).counts.codeLinks, { timeout: 30_000 }).toBe(2)

  // the tab, after a reload: every group in its order
  await editor.reload()
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await openPanel(editor, 'feature-connected')
  await expect(panel(editor)).toBeVisible()
  expect(await editor.locator('[data-connected-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-connected-group')))).toEqual(['specs', 'designs', 'systemDesigns', 'workItems', 'codeLinks'])
  // the two specs, open first, with how much is done
  expect(await group(editor, 'specs').locator('[data-connected-spec]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-connected-spec')}:${e.getAttribute('data-spec-state')}`))).toEqual(['pay-by-card:open', 'saved-cards:finished'])
  await expect(group(editor, 'specs').locator('[data-connected-spec="pay-by-card"]')).toContainText(en('specs.features.connected.spec.items_other', { count: 7, done: 1 }))
  // their designs
  await expect(group(editor, 'designs').locator('[data-connected-design]')).toHaveText([en('specs.features.connected.design.of', { spec: 'Pay by card' }), en('specs.features.connected.design.of', { spec: 'Saved cards' })])
  // the eight work items with status; Search's is not there
  const rows = group(editor, 'workItems').locator('[data-connected-item]')
  await expect(rows).toHaveCount(8)
  expect(await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-item-status')))).toEqual([...STATUSES, 'done'])
  await expect(rows.nth(3)).toContainText(en('specs.workItems.status.blocked'))
  await expect(rows.nth(4)).toContainText(en('specs.workItems.status.canceled'))
  await expect(group(editor, 'workItems')).not.toContainText('Search index')
  await expect(group(editor, 'workItems').locator('h3')).toContainText('8')
  // the code links with their status, and the system design it links to
  await expect(group(editor, 'codeLinks').locator('[data-connected-code]')).toHaveText([/src\/cart\.ts:10-20/, /src\/pay\.ts/])
  await expect(group(editor, 'codeLinks').locator('[data-link-status="unchecked"]')).toHaveCount(2)
  await expect(group(editor, 'systemDesigns').locator('[data-connected-system-design="billing"]')).toHaveAttribute('data-direction', 'to')
  await expectNoSeriousViolations(editor, { include: '[data-feature-connected]' })
  // a row opens its item
  await group(editor, 'workItems').getByRole('link', { name: 'Pay step 4' }).click()
  await expect(editor).toHaveURL(new RegExp(`/specs/CONN/items/${items[3]!.key}$`))
  await editor.goBack()
  await expect(editor.locator('[data-project-doc="checkout"]')).toBeVisible()

  // the Viewer reads the same tab; a new status reaches it without a reload
  await openFeature(viewer, team, 'CONN', 'checkout')
  await openPanel(viewer, 'feature-connected')
  await expect(group(viewer, 'workItems').locator('[data-connected-item]')).toHaveCount(8)
  await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: items[2]!.key }, body: { version: items[2]!.version, status: 'in_review' } })
  await expect(group(viewer, 'workItems').locator(`[data-connected-item="${items[2]!.key}"]`)).toHaveAttribute('data-item-status', 'in_review', { timeout: 15_000 })

  // the graph: by keyboard, in a dialog, drawn to its width, nothing of it can run; axe with it open; Escape gives the
  // focus back to the button; the list never left
  const toggle = viewer.locator('[data-connected-graph-toggle]')
  await toggle.focus()
  await viewer.keyboard.press('Enter')
  const dialog = viewer.locator('[data-settings-dialog="feature-connected-graph"]')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('h2')).toHaveText(en('specs.features.connected.graphTitle', { title: 'Checkout 🛒' }))
  await expect(viewer.locator('[data-connected-graph="drawn"]')).toHaveCount(1, { timeout: 20_000 })
  const drawing = dialog.locator('[data-connected-graph-drawing]')
  await expect(drawing).toHaveAttribute('role', 'img')
  await expect(drawing).toHaveAttribute('aria-label', en('specs.features.connected.graphLabel', { title: 'Checkout 🛒' }))
  await expect(drawing.locator('svg')).toHaveCount(1)
  await expect(drawing.locator('svg')).toContainText('Pay by card')
  await expect(drawing.locator('svg')).toContainText('Billing')
  expect(await runnable(drawing)).toEqual([])
  // scaled to the dialog, never above its own size nor below four fifths of it
  const fit = await drawing.evaluate((el) => {
    const svg = el.querySelector('svg')!
    return { width: svg.getBoundingClientRect().width, natural: Number(svg.getAttribute('data-natural-width')), box: el.clientWidth }
  })
  expect(fit.width).toBeLessThanOrEqual(fit.natural + 1)
  expect(fit.width).toBeGreaterThanOrEqual(fit.natural * 0.8 - 1)
  expect(fit.width).toBeLessThanOrEqual(Math.max(fit.box, fit.natural * 0.8) + 1)
  await expectNoSeriousViolations(viewer, { include: '[data-settings-dialog="feature-connected-graph"]' })
  await dialog.screenshot({ path: test.info().outputPath('connected-graph.png') })
  await viewer.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(toggle).toBeFocused()
  await expect(group(viewer, 'workItems').locator('[data-connected-item]')).toHaveCount(8)
  // and Close
  await toggle.click()
  await dialog.locator('[data-connected-graph-close]').click()
  await expect(dialog).toHaveCount(0)

  // 320 px: the tab fits
  await viewer.setViewportSize({ width: 320, height: 800 })
  await expect(panel(viewer).or(tab(viewer))).not.toHaveCount(0)
  if ((await isNewPage(viewer)) || (await tab(viewer).isVisible())) await openPanel(viewer, 'feature-connected')
  await expect(panel(viewer)).toBeVisible()
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true)
  await panel(viewer).screenshot({ path: test.info().outputPath('connected-320.png') })
  // the graph's dialog fits too: the drawing keeps a readable size and scrolls inside its box
  await viewer.locator('[data-connected-graph-toggle]').click()
  await expect(viewer.locator('[data-connected-graph="drawn"]')).toHaveCount(1, { timeout: 20_000 })
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true)
  expect(await drawing.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await dialog.screenshot({ path: test.info().outputPath('connected-graph-320.png') })
  await viewer.keyboard.press('Escape')
  await viewer.setViewportSize({ width: 1280, height: 800 })

  // Mia, an editor of the organisation with no role on the private project: neither the feature nor its tab
  const refused = await clientOf(team, mia).call('specs.features.connected', { params: { orgId: team.orgId, documentId: checkout.id } }).then(() => 'read', (error: { status?: number }) => error.status)
  expect(refused).toBe(404)
  team.people[MIA]!.consoleGuard.allow(/404/)
  await mia.goto(featurePage(team, 'CONN', 'checkout'))
  await expect(mia.locator('[data-project-doc="checkout"]')).toHaveCount(0)
  await expect(tab(mia)).toHaveCount(0)
  // shared with her, she reads the feature but is not offered the tab (everything in it is the project's)
  await client.call('specs.shares.put', { params: { orgId: team.orgId, documentId: checkout.id, userId: team.people[MIA]!.userId }, body: { role: 'viewer' } })
  await mia.goto(`${specsPaths.home(team.orgSlug)}/shared/${checkout.id}`)
  await expect(mia.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(mia.locator('[data-side-panel-tab], [data-frame-tab]').first()).toBeVisible()
  await expect(tab(mia)).toHaveCount(0)

  // "Everything connected" (LNK-2, with the new screens on) holds what the tab holds, takes its place while it is open, and gives it back
  await setNewScreens(team, true)
  await openShown(editor, team, featurePage(team, 'CONN', 'checkout'), editor.locator('[data-editor-ready="true"]'))
  if (!(await panel(editor).isVisible())) await openPanel(editor, 'feature-connected')
  await expect(group(editor, 'workItems').locator('[data-connected-item]')).toHaveCount(8)
  await editor.locator('[data-connections-button]').click()
  const sheet = editor.locator('[data-side-sheet]')
  await expect(editor.locator('[data-connections-map]')).toBeVisible()
  await expect(panel(editor)).toBeHidden()
  await sheet.locator('[data-connections-view="list"]').click()
  await sheet.locator('[data-list-group="work_item"] [data-list-fold]').click()
  const connected = sheet.locator('[data-list-row]')
  await expect(sheet.locator('[data-list-row^="spec:"]')).toHaveCount(2)
  await expect(sheet.locator('[data-list-row^="work_item:"]')).toHaveCount(8)
  for (const name of ['Pay by card', 'Saved cards', ...STATUSES.map((_, i) => `Pay step ${i + 1}`), 'Store the card token', 'Billing', 'src/cart.ts', 'src/pay.ts']) await expect(connected.filter({ hasText: name })).not.toHaveCount(0)
  await expect(connected.filter({ hasText: 'Search' })).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-side-sheet]' })
  await sheet.locator('[data-connections-view="map"]').click()
  await expect(editor.locator('[data-connections-map]')).toBeVisible()
  await expectNoSeriousViolations(editor, { include: '[data-side-sheet]' })
  await editor.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(group(editor, 'workItems').locator('[data-connected-item]')).toHaveCount(8)
})
