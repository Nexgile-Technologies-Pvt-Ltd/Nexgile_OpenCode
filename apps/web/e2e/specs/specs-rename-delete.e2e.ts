/**
 * Rename and Delete on the page of a spec, a product document and a system design document, and the deleted specs of a
 * project (#1277), on the local stack:
 *
 * - An Editor renames a spec (the address stays) and sees no Delete; an empty title is refused in the dialog.
 * - An Owner deletes it with a double click on the confirmation (one request), and lands on the project's specs (with the new
 *   screens the page Requirements), where
 *   Deleted specs lists it with its date; an Editor sees no such list; Restore brings it back with its text.
 * - A restore whose folder name a newer spec took says so, and the spec stays in the list.
 * - A product document gets another title and name: the page follows the new name, a taken name is said under the
 *   field; deleting leads to the Product page. A system design document the same way under Design. Both are in the same
 *   list then, each with what it is, and Restore brings them back.
 * - A feature that is deleted by mistake: its sub-features move up, and Restore puts them below it again, with its text,
 *   its comment and the source of its rule, also in the tree of a Viewer who has the page open. The page that links to it is under
 *   its Linked from again, and search finds its comment at once (#2531).
 * - An API contract that is deleted by mistake: a Viewer who has it open reads who can restore it, and sees it again after; a new contract
 *   with its name is in the way, which the list says.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { inDocumentMenu, isInDocumentMenu } from './support/document-actions.ts'
import { openPanel } from './support/side-panel.ts'
import { seedDocument, seedDocuments } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const dialog = (page: Page, name: 'rename-item' | 'delete-item') => page.locator(`[data-settings-dialog="${name}"]`)
const deletedRow = (page: Page, slug: string) => page.locator(`[data-deleted-spec="${slug}"]`)
const deletedDocument = (page: Page, name: string) => page.locator(`[data-deleted-document="${name}"]`)
const said = (page: Page) => page.locator('[data-deleted-specs] [role=status]')

test('a spec is renamed by an Editor, deleted by an Owner, and restored from the project\'s deleted specs', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Rename', key: 'REN' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const editor = team.people[EDITOR]!
  const spec = await createSpec(team, project.id, { name: 'Refnud reasons', type: 'feature', description: 'Kept text.' })
  const home = specsPaths.project(team.orgSlug, 'REN')
  const list = `${home}/requirements`

  // the Editor: Rename, no Delete
  const as = editor.page
  await as.goto(`${home}/s/${spec.slug}`)
  await expect.poll(() => isInDocumentMenu(as, '[data-item-rename="spec"]')).toBe(true)
  expect(await isInDocumentMenu(as, '[data-item-delete]')).toBe(false)
  await (await inDocumentMenu(as, '[data-item-rename="spec"]')).click()
  await expectNoSeriousViolations(as)
  const title = dialog(as, 'rename-item').getByLabel(en('specs.productDocs.new.title'), { exact: true })
  await title.fill('  ')
  await dialog(as, 'rename-item').locator('[data-item-rename-save]').click()
  await expect(dialog(as, 'rename-item')).toContainText(en('specs.productDocs.new.titleRequired'))
  await title.fill('Refund <b>reasons</b> 💳')
  await title.press('Enter')
  await expect(dialog(as, 'rename-item')).toHaveCount(0)
  await expect(as.getByRole('heading', { level: 1, name: 'Refund <b>reasons</b> 💳' })).toBeVisible()
  await expect(as).toHaveURL(new RegExp(`/s/${spec.slug}`))

  // the Owner: Delete, one request for a double click, and the list of deleted specs
  await page.goto(`${home}/s/${spec.slug}`)
  const deletes: string[] = []
  page.on('request', (request) => { if (request.method() === 'DELETE' && request.url().includes(`/specs/${spec.id}`)) deletes.push(request.url()) })
  await (await inDocumentMenu(page, '[data-item-delete="spec"]')).click()
  await expect(dialog(page, 'delete-item')).toContainText(en('specs.itemActions.delete.question', { title: 'Refund <b>reasons</b> 💳' }))
  await expectNoSeriousViolations(page)
  // the open pages ask for the spec again when the news of its deletion arrives before they have left it
  for (const guard of [consoleGuard, editor.consoleGuard]) guard.allow(/status of 404/)
  await dialog(page, 'delete-item').locator('[data-item-delete-confirm]').dblclick()
  await expect(page).toHaveURL(`${stack.web}${list}`)
  await expect(deletedRow(page, spec.slug)).toContainText('Refund <b>reasons</b> 💳')
  expect(deletes).toHaveLength(1)
  await expectNoSeriousViolations(page)
  // what is gone is no way to go on
  await page.goto(home)
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect(page.locator(`a[href*="/s/${spec.slug}"]`)).toHaveCount(0)
  await page.goto(list)
  await as.goto(list)
  await expect(as.locator('[data-specs-empty="specs"], [data-place-empty], [data-activity-list]').first()).toBeVisible()
  await expect(as.locator('[data-deleted-specs]')).toHaveCount(0)
  await expect(clientOf(team, editor).call('specs.specs.listDeleted', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).rejects.toMatchObject({ status: 403 })

  // a newer spec with the same folder name: said, and nothing is lost
  consoleGuard.allow(/status of 409/)
  const newer = await createSpec(team, project.id, { name: 'Refnud reasons', type: 'feature' })
  const restore = page.getByRole('button', { name: en('specs.project.archived.restoreOf', { name: 'Refund <b>reasons</b> 💳' }) })
  await restore.click()
  await expect(deletedRow(page, spec.slug)).toContainText(en('specs.deletedSpecs.nameTaken'))
  await clientOf(team).call('specs.specs.delete', { params: { orgId: team.orgId, specId: newer.id } })
  // Its row, of the same folder name, comes in above, and would move the button away from the click
  await expect(deletedRow(page, newer.slug)).toHaveCount(2)
  await restore.click()
  await expect(said(page)).toHaveText(en('specs.deletedSpecs.restored', { title: 'Refund <b>reasons</b> 💳' }))
  await expect(restore).toHaveCount(0)
  await page.goto(`${home}/s/${spec.slug}`)
  await expect(page.locator('.ProseMirror')).toContainText('Kept text.')

  // The list was open when a spec's last day ended: Restore says so, and its row goes with the new list
  await page.goto(list)
  await expect(deletedRow(page, newer.slug)).toBeVisible()
  await page.route(`**/specs/${newer.id}/restore`, (route) => route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'Not found' } } }))
  await page.route('**/deleted-specs?*', (route) => route.fulfill({ json: { items: [], nextCursor: null } }))
  await deletedRow(page, newer.slug).getByRole('button').click()
  await expect(said(page)).toHaveText(en('specs.project.archived.gone', { name: 'Refnud reasons' }))
  await expect(deletedRow(page, newer.slug)).toHaveCount(0)
})

test('a product document and a design document get another title and name, and are deleted', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Rename docs', key: 'RED' })
  const params = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  await client.call('specs.projectDocs.create', { params, body: { kind: 'product', name: 'taken', title: 'Taken' } })
  await client.call('specs.projectDocs.create', { params, body: { kind: 'steering', name: 'payemnts', title: 'Payemnts' } })
  await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'overveiw', title: 'Overveiw', scope: 'overview' } as never })

  // the open page may ask once more for its comments, its checks or what it mentions when the text is deleted and the page has not left it yet
  consoleGuard.allow(/\/documents\/[\w-]+\/(checks|comment-threads|mentions|links)(\?|$)/)
  for (const [tab, old, name] of [['product', 'payemnts', 'payments'], ['design', 'overveiw', 'overview']] as const) {
    await page.goto(`${specsPaths.project(team.orgSlug, 'RED')}/${tab}/${old}`)
    await (await inDocumentMenu(page, '[data-item-rename="document"]')).click()
    const box = dialog(page, 'rename-item')
    await box.getByLabel(en('specs.productDocs.new.title'), { exact: true }).fill('Payments')
    const field = box.getByLabel(en('specs.productDocs.new.name'), { exact: true })
    if (tab === 'product') {
      consoleGuard.allow(/status of 409/)
      await field.fill('taken')
      await box.locator('[data-item-rename-save]').click()
      await expect(box).toContainText(en('specs.productDocs.errors.nameTaken'))
    }
    await field.fill(name)
    await box.locator('[data-item-rename-save]').click()
    await expect(page).toHaveURL(new RegExp(`/${tab}/${name}$`))
    await expect(page.getByRole('heading', { level: 1, name: 'Payments' }).first()).toBeVisible()
    await expectNoSeriousViolations(page)
    await (await inDocumentMenu(page, '[data-item-delete="document"]')).click()
    await expect(dialog(page, 'delete-item')).toContainText(en('specs.itemActions.delete.documentEffect'))
    await dialog(page, 'delete-item').locator('[data-item-delete-confirm]').click()
    await expect(page).toHaveURL(new RegExp(`/${tab}$`))
    await expect(page.getByText(`${name}.md`)).toHaveCount(0)
  }

  // both are in the list of what was deleted, the last one first, each with what it is
  await page.goto(`${specsPaths.project(team.orgSlug, 'RED')}/requirements`)
  await expect(page.locator('[data-deleted-document]')).toHaveCount(2)
  await expect(page.locator('[data-deleted-document]').first()).toContainText(en('specs.productDocs.kind.systemDesign'))
  await expect(deletedDocument(page, 'payments')).toContainText(en('specs.productDocs.kind.steering'))
  await expectNoSeriousViolations(page)
  for (const [name, left] of [['payments', 1], ['overview', 0]] as const) {
    await deletedDocument(page, name).getByRole('button', { name: en('specs.project.archived.restoreOf', { name: 'Payments' }) }).click()
    await expect(said(page)).toHaveText(en('specs.deletedSpecs.restored', { title: 'Payments' }))
    await expect(page.locator('[data-deleted-document]')).toHaveCount(left)
  }
  for (const at of ['product/payments', 'design/overview']) {
    await page.goto(`${specsPaths.project(team.orgSlug, 'RED')}/${at}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Payments' }).first()).toBeVisible()
  }
})

test('a feature that is deleted by mistake comes back to its place, with its sub-features, its text, its comment and its source', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'By mistake', key: 'BYM' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  const ids = new Map<string, string>()
  for (const [name, title, parent] of [['buying', 'Buying', null], ['cards', 'Cards', 'buying'], ['invoices', 'Invoices', 'buying'], ['search', 'Search', null]] as const) {
    const { id } = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name, title } })
    ids.set(name, id)
    if (parent) await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: id }, body: { parentId: ids.get(parent)! } })
  }
  const buying = { orgId: team.orgId, documentId: ids.get('buying')! }
  await seedDocument(team, buying.documentId, '# Buying\n\n## Requirements\n\n- REQ-BUY-001: THE SYSTEM SHALL charge a card once.\n')
  await client.call('specs.sources.create', { params: buying, body: { anchor: 'REQ-BUY-001', target: { kind: 'statement', statement: 'Decided by the head of payments.' } } }, { idempotencyKey: randomUUID() })
  await client.call('specs.comments.createThread', { params: buying, body: { anchor: { type: 'document' }, body: 'Also for gift cards?' } }, { idempotencyKey: randomUUID() })
  // a page that was written before it names it, and one that comes later
  const { id: map } = await client.call('specs.projectDocs.create', { params, body: { kind: 'steering', name: 'map', title: 'Where things are' } })
  await seedDocuments(team, [{ document: map, markdown: '# Where things are\n\nStart with [buying](../features/buying.md), then [returns](../features/returns.md).\n' }], { links: true })
  const leadsTo = async () => (await client.call('specs.designDocs.links', { params: { orgId: team.orgId, documentId: map } })).items.map((link) => link.targetDocumentId ?? link.kind)
  expect(await leadsTo()).toEqual([buying.documentId, 'code'])
  const found = async () => (await client.call('specs.search.query', { params: { orgId: team.orgId }, query: { q: 'project:BYM gift cards' } })).items.filter((item) => item.objectType === 'comment').map((item) => item.documentId)
  await expect.poll(found, { timeout: 30_000 }).toEqual([buying.documentId])
  const treeOf = async () => (await client.call('specs.features.tree', { params })).items.map((n) => `${n.name}@${n.level}`)
  const before = ['buying@1', 'cards@2', 'invoices@2', 'search@1']
  expect(await treeOf()).toEqual(before)

  const viewer = team.people[VIEWER]!
  const features = `${specsPaths.project(team.orgSlug, 'BYM')}/features`
  const rows = (at: Page) => at.locator('[data-features-list] [data-feature-row]').evaluateAll((all) => all.map((r) => `${r.getAttribute('data-feature-row')}@${r.getAttribute('aria-level')}`))
  await viewer.page.goto(features)
  await expect(viewer.page.locator('[data-feature-row="search"]')).toBeVisible()

  // the Owner deletes it on its own page; the dialog says who can bring it back, how long, and where
  for (const guard of [consoleGuard, viewer.consoleGuard]) guard.allow(buying.documentId)
  await page.goto(`${features}/buying`)
  await (await inDocumentMenu(page, '[data-item-delete="feature"]')).click()
  const ask = page.locator('[data-settings-dialog="delete-feature"]')
  await expect(ask).toContainText(en('specs.features.delete.effect'))
  await ask.locator('[data-delete-feature-confirm]').click()
  await expect(ask).toHaveCount(0)
  await expect.poll(treeOf).toEqual(['cards@1', 'invoices@1', 'search@1'])
  expect(await leadsTo()).toEqual(['code', 'code'])
  await expect.poll(found, { timeout: 30_000 }).toEqual([])
  await expect.poll(() => rows(viewer.page), { timeout: 20_000 }).toEqual(['cards@1', 'invoices@1', 'search@1'])

  const home = specsPaths.project(team.orgSlug, 'BYM')
  await page.goto(`${home}/requirements`)
  await expect(deletedDocument(page, 'buying')).toContainText(en('specs.productDocs.kind.feature'))
  await deletedDocument(page, 'buying').getByRole('button').click()
  await expect(said(page)).toHaveText(en('specs.deletedSpecs.restoredWithFeatures_other', { title: 'Buying', count: 2 }))
  await expect(page.locator('[data-deleted-document]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  expect(await treeOf()).toEqual(before)
  await expect.poll(() => rows(viewer.page), { timeout: 20_000 }).toEqual(before)

  await page.goto(`${features}/buying`)
  await expect(page.locator('.ProseMirror')).toContainText('THE SYSTEM SHALL charge a card once.')
  await openPanel(page, 'design-docs.backlinks')
  await expect(page.locator(`[data-backlink="${map}"]`)).toContainText('Where things are')
  await expect.poll(found, { message: 'by the job of the restore, not by the one that looks every ten minutes', timeout: 30_000 }).toEqual([buying.documentId])
  const { id: returns } = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'returns', title: 'Returns' } })
  expect(await leadsTo()).toEqual([buying.documentId, returns])
  expect((await client.call('specs.sources.list', { params: buying })).items.map((s) => s.anchor)).toEqual(['REQ-BUY-001'])
  expect((await client.call('specs.comments.listThreads', { params: buying, query: {} })).items).toHaveLength(1)
})

test('an API contract that is deleted by mistake comes back, also for a colleague who has it open; a new one with its name is in the way', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.slow()
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Contract back', key: 'CBK' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const client = clientOf(team)
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  const params = { orgId: team.orgId, specId: spec.id }
  const name = 'orders.openapi.yaml'
  const contract = await client.call('specs.contracts.create', { params, body: { name } })
  const address = `${specsPaths.project(team.orgSlug, 'CBK')}/s/${spec.slug}/contract/${contract.id}`
  const viewer = team.people[VIEWER]!
  await viewer.page.goto(address)
  await expect(viewer.page.locator(`[data-spec-contract="${name}"]`)).toBeVisible()

  for (const guard of [consoleGuard, viewer.consoleGuard]) guard.allow(contract.id)
  await page.goto(address)
  await (await inDocumentMenu(page, '[data-contract-action="delete"]')).click()
  const ask = page.locator('[data-settings-dialog="delete-contract"]')
  await expect(ask).toContainText(en('specs.contracts.delete.description'))
  await ask.getByRole('button', { name: en('specs.contracts.delete.submit'), exact: true }).click()
  await expect(ask).toHaveCount(0)
  // the colleague reads what happened and who can help
  await expect(viewer.page.locator(`[data-contract-deleted="${name}"]`)).toHaveText(en('specs.contracts.deletedByOther', { name }), { timeout: 20_000 })

  const newer = await client.call('specs.contracts.create', { params, body: { name } })
  const home = specsPaths.project(team.orgSlug, 'CBK')
  await page.goto(`${home}/requirements`)
  const row = deletedDocument(page, name)
  await expect(row).toContainText(en('specs.deletedSpecs.contract', { spec: 'Checkout' }))
  consoleGuard.allow(/status of 409/)
  await row.getByRole('button').click()
  await expect(row).toContainText(en('specs.deletedSpecs.contractNameTaken'))
  await expectNoSeriousViolations(page)
  await client.call('specs.contracts.delete', { params: { orgId: team.orgId, documentId: newer.id } })
  // both have the name: the older one is the last in the list
  await page.reload()
  await expect(row).toHaveCount(2)
  await row.last().getByRole('button').click()
  await expect(said(page)).toHaveText(en('specs.deletedSpecs.restored', { title: name }))
  await expect(row).toHaveCount(1)
  // the page that the colleague left open shows it again
  await expect(viewer.page.locator(`[data-spec-contract="${name}"]`)).toBeVisible({ timeout: 20_000 })
  await page.goto(address)
  await expect(page.locator(`[data-spec-contract="${name}"]`)).toBeVisible()
})
