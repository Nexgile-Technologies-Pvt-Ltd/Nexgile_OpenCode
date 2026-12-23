/**
 * RPL-8 (#1044): two shops become one, in the browser, on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`): an online shop and a till, with features of the same and of other names, and a contract of the first one.
 *
 * - **From the empty page to the new product's features** (every browser the run has): by keyboard from the features to the form that starts it;
 *   five rows of seven features; rows joined and split; facts typed; one choice and several at once, with what a contract promises;
 *   what another person chose meanwhile stays; the sums of each product; the tree with a row left open, made in two goes; what a
 *   product's own list says then; who reads only one product; a Viewer; the kill switch; deleting; axe on the page and its dialogs; 320 px.
 *
 * The rows of 40 and 40 features, the rights, the limits and the copies are tested in platform-api
 * (`product-merges.integration.ts`), what the agent reads and proposes in `product-merges-agent.integration.ts` and
 * `test/skill-harness/product-merge.test.ts`.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const BEN = 'member@acme.test'
const VIC = 'viewer@acme.test'
const NAME = 'Beide Läden werden einer'

const mergeUrl = (team: SpecsTeam, search = '') => `${specsPaths.project(team.orgSlug, 'NEU')}/merge${search}`
const row = (page: Page, name: string) => page.locator('[data-merge-row]').filter({ has: page.getByRole('heading', { name, exact: true }) })
const dialog = (page: Page) => page.locator('dialog[open]')
const field = (page: Page, key: string) => dialog(page).getByLabel(en(key), { exact: true })
const done = (page: Page) => page.locator('[data-merge-done]')
const save = async (page: Page) => {
  await page.locator('[data-merge-save]').click()
  await expect(dialog(page)).toHaveCount(0)
}
/** What becomes of a product's features: taken, another's taken, new, dropped, open. They always add up to all of them. */
const sums = (page: Page, side: 'a' | 'b') =>
  expect.poll(async () => {
    const card = page.locator(`[data-merge-side="${side}"]`)
    const parts = (await card.locator('[data-merge-part]').allTextContents()).map(Number)
    expect(parts.reduce((x, y) => x + y, 0), 'the parts add up').toBe(Number(await card.getAttribute('data-merge-total')))
    return parts.join(' ')
  })
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}

async function feature(team: SpecsTeam, projectId: string, title: string, rules: readonly string[], parentId?: string): Promise<string> {
  const client = clientOf(team)
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const doc = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'feature', name, title } })
  if (parentId) await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: doc.id }, body: { parentId } })
  await seedDocument(team, doc.id, [`# ${title}`, '', '## Requirements', '', ...rules.map((r) => `- ${r}`), ''].join('\n'))
  return doc.id
}
/** A contract of the project with one clause that asks for `documentId`. */
async function contract(team: SpecsTeam, projectId: string, documentId: string): Promise<void> {
  const client = clientOf(team)
  const bytes = Buffer.from('# Vertrag\n\n4.2 Der Warenkorb behält die Ware 30 Tage.\n')
  const file = { name: 'vertrag.md', contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
  const to = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body: { files: [file] } }, { idempotencyKey: randomUUID() })).uploads[0]!
  expect((await fetch(to.url, { method: 'PUT', headers: to.headers, body: bytes })).ok).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: to.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: to.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  const at = { orgId: team.orgId, projectId }
  const list = await client.call('specs.demandLists.create', { params: at, body: { name: 'Vertrag mit Kaufhaus Lind', kind: 'contract', fileIds: [to.fileId] } }, { idempotencyKey: randomUUID() })
  const clause = await client.call('specs.demands.create', { params: { ...at, listId: list.id }, body: { text: 'Der Warenkorb behält die Ware 30 Tage.', number: '4.2', title: null, kind: 'must', sectionId: null } }, { idempotencyKey: randomUUID() })
  await client.call('specs.demandLinks.create', { params: { ...at, listId: list.id, demandId: clause.id }, body: { documentId, anchor: 'Requirements' } })
}

test('RPL-8: two shops become one: rows, choices, sums and the new tree; a contract; two people at once; who may what; the kill switch; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const client = clientOf(team)
  const { orgId } = team
  const web = await createProject(team, { name: 'Webladen', key: 'WEB', visibility: 'private' })
  const till = await createProject(team, { name: 'Kasse Süd', key: 'KAS', visibility: 'private' })
  const shop = await createProject(team, { name: 'Neuer Laden', key: 'NEU', visibility: 'private' })
  for (const project of [web, till, shop]) await addProjectMember(team, project.id, ANA, 'editor')
  // Ben reads one of the two old products only
  for (const project of [web, shop]) await addProjectMember(team, project.id, BEN, 'editor')
  await addProjectMember(team, shop.id, VIC, 'viewer')
  const orders = await feature(team, web.id, 'Orders', ['An order has a number.'])
  const cart = await feature(team, web.id, 'Cart', ['The cart keeps its goods for 30 days.'], orders)
  await feature(team, web.id, 'Vouchers', ['A voucher is used once.'])
  await feature(team, web.id, 'Wish list', ['A wish list has at most 50 goods.'])
  const tillOrders = await feature(team, till.id, 'Orders', ['An order has a number of nine digits.'])
  await feature(team, till.id, 'Basket', ['The basket is emptied every evening.'], tillOrders)
  await feature(team, till.id, 'Vouchers', ['A voucher can be used in parts.'])
  await contract(team, web.id, cart)

  // from the features, by keyboard, to the form; it says what is missing, and goes there
  const [ana, ben, vic] = [ANA, BEN, VIC].map((who) => team.people[who]!.page) as [Page, Page, Page]
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, 'NEU')}/features`, ana.getByRole('link', { name: en('specs.productMerge.title') }).first())
  await ana.getByRole('link', { name: en('specs.productMerge.title') }).first().focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-merge-none]')).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'main' })
  await openShown(vic, team, mergeUrl(team), vic.locator('[data-merge-none]'))
  await expect(vic.locator('[data-merge-start]')).toHaveCount(0)
  await ana.locator('[data-merge-start]').focus()
  await ana.keyboard.press('Enter')
  await expect(field(ana, 'specs.productMerge.start.name')).toBeFocused()
  await ana.keyboard.press('Enter')
  await expect(ana.getByText(en('specs.productMerge.start.nameMissing'))).toBeVisible()
  await ana.keyboard.type(NAME)
  await ana.keyboard.press('Enter')
  const product = (n: number) => dialog(ana).locator(`[data-merge-start-side="${n}"]`)
  await expect(product(0).locator('select').first()).toBeFocused()
  await product(0).locator('select').first().selectOption({ label: 'Webladen' })
  // the same product twice is refused, and what was chosen stays
  await product(1).locator('select').first().selectOption({ label: 'Webladen' })
  team.people[ANA]!.consoleGuard.allow(/status of 409/)
  await ana.locator('[data-merge-save]').click()
  await expect(dialog(ana).getByText(en('specs.productMerge.errors.sidesOverlap'))).toBeVisible()
  await ana.locator('[data-merge-start-more]').click()
  await expect(product(2)).toBeVisible()
  await expect(ana.locator('[data-merge-start-more]')).toHaveCount(0)
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form that starts it')
  await product(2).locator('[data-merge-start-less]').click()
  await product(1).locator('select').first().selectOption({ label: 'Kasse Süd' })
  await ana.locator('[data-merge-save]').dblclick()
  await expect(dialog(ana)).toHaveCount(0)

  // seven features make five rows: two names are in both
  await expect(ana.locator('[data-merge-row]')).toHaveCount(5)
  await expect(ana).toHaveURL(/\?merge=/)
  const params = { orgId, projectId: shop.id, mergeId: new URL(ana.url()).searchParams.get('merge')! }
  expect((await client.call('specs.productMerges.list', { params: { orgId, projectId: shop.id } })).items).toHaveLength(1)
  await expect(ana.locator('[data-merge-rows="5"][data-merge-common="2"][data-merge-chosen="0"]')).toBeVisible()
  await sums(ana, 'a').toBe('0 0 0 0 4')
  await sums(ana, 'b').toBe('0 0 0 0 3')
  await expect(row(ana, 'Cart').locator('[data-merge-promises="1"]')).toContainText('Der Warenkorb behält die Ware 30 Tage.')
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'the rows')
  await reloadShown(vic, team, vic.locator('[data-merge-row]').first())
  await expect(vic.locator('[data-merge] button, [data-merge] input[type="checkbox"]')).toHaveCount(0)
  // a reader of the new product alone: the names, and neither a clause nor a link into the old ones
  await expect(vic.locator('[data-merge-side-note]')).toHaveCount(2)
  await expect(vic.locator('main')).not.toContainText('30 Tage')
  await expect(vic.locator('[data-merge-row] a')).toHaveCount(0)

  // the cart and the basket are the same: ticked by keyboard, and one row
  await row(ana, 'Cart').locator('[data-merge-tick]').focus()
  await ana.keyboard.press('Space')
  await expect(ana.locator('[data-merge-join]')).toHaveCount(0)
  await row(ana, 'Basket').locator('[data-merge-tick]').check()
  await expect(ana.locator('[data-merge-bar="2"]')).toBeVisible()
  await ana.locator('[data-merge-join]').click()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await save(ana)
  await expect(ana.locator('[data-merge-row]')).toHaveCount(4)
  await expect(row(ana, 'Cart').locator('[data-merge-feature]')).toHaveCount(2)
  await expect(vic.locator('[data-merge-row]')).toHaveCount(4)

  // what people know: a wrong number is said, and goes there
  await row(ana, 'Cart').locator('[data-merge-edit]').click()
  const facts = (side: string) => dialog(ana).locator(`[data-merge-facts="${side}"]`)
  await expect(field(ana, 'specs.productMerge.row.newName')).toBeFocused()
  await facts('a').getByLabel(en('specs.productMerge.row.customers')).fill('viele')
  await ana.keyboard.press('Enter')
  await expect(facts('a').getByLabel(en('specs.productMerge.row.customers'))).toBeFocused()
  await facts('a').getByLabel(en('specs.productMerge.row.customers')).fill('1,200')
  await facts('a').getByLabel(en('specs.productMerge.row.since')).fill('2014')
  await facts('b').getByLabel(en('specs.productMerge.row.risk')).selectOption('high')
  await field(ana, 'specs.productMerge.row.difference').fill('Nur der Webladen behält die Ware.')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form of a row')
  await save(ana)
  for (const words of ['1,200 customers', 'since 2014', 'risk: high', 'Nur der Webladen behält die Ware.']) await expect(row(ana, 'Cart')).toContainText(words)

  // the till's basket is taken: the contract of the web shop is named before it is saved
  await row(ana, 'Cart').locator('[data-merge-choose]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-merge-pick="side:a"] input')).toBeFocused()
  await ana.locator('[data-merge-save]').click()
  await expect(ana.getByText(en('specs.productMerge.choose.whatMissing'))).toBeVisible()
  await expect(ana.locator('[data-merge-lost]')).toHaveCount(0)
  await ana.locator('[data-merge-pick="side:b"] input').check()
  await expect(ana.locator('[data-merge-lost="1"]')).toContainText('Cart (Webladen)')
  await ana.locator('[data-merge-save]').click()
  await expect(ana.getByText(en('specs.productMerge.choose.reasonMissing'))).toBeVisible()
  await expect(field(ana, 'specs.productMerge.choose.reason')).toBeFocused()
  await ana.keyboard.type('Der Korb der Kasse ist schneller.')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form of a choice')
  await save(ana)
  await expect(done(ana)).toContainText('saved for 1 row')
  await expect(row(ana, 'Basket').locator('[data-merge-choice="side"]')).toHaveText('Take from Kasse Süd')
  await expect(row(ana, 'Basket').locator('[data-merge-touched="1200"]')).toBeVisible()
  await sums(ana, 'a').toBe('0 1 0 0 3')
  await sums(ana, 'b').toBe('1 0 0 0 2')

  // Ben cannot read the till: he chooses for the web shop's own rows and for no other
  await openShown(ben, team, mergeUrl(team), ben.locator('[data-merge-row]').first())
  await expect(row(ben, 'Orders').locator('[data-merge-hidden]')).toBeVisible()
  await expect(ben.locator('[data-merge-choose]')).toHaveCount(1)
  // both have the form open; the second one is told, and what he typed stays
  await row(ana, 'Wish list').locator('[data-merge-choose]').click()
  await row(ben, 'Wish list').locator('[data-merge-choose]').click()
  await ben.locator('[data-merge-pick="new"] input').check()
  await field(ben, 'specs.productMerge.choose.reason').fill('Mit Freunden teilen.')
  await ana.locator('[data-merge-pick="drop"] input').check()
  await field(ana, 'specs.productMerge.choose.reason').fill('Niemand nutzt sie.')
  await save(ana)
  await expect(row(ben, 'Wish list').locator('[data-merge-choice="drop"]')).toBeVisible()
  await expect(field(ben, 'specs.productMerge.choose.reason')).toHaveValue('Mit Freunden teilen.')
  await ben.keyboard.press('Escape')
  await expect(row(ben, 'Wish list')).toContainText('Niemand nutzt sie.')

  // several at once: the web shop has both; one filter each, and the address keeps it
  await ana.locator('#merge-show').selectOption('open')
  await expect(ana.locator('[data-merge-row]')).toHaveCount(2)
  await expect(ana).toHaveURL(/show=open/)
  await row(ana, 'Vouchers').locator('[data-merge-tick]').check()
  await ana.locator('[data-merge-choose-ticked]').click()
  await ana.locator('[data-merge-pick="side:a"] input').check()
  await field(ana, 'specs.productMerge.choose.reason').fill('Einfacher.')
  await save(ana)
  await expect(ana.locator('[data-merge-row]')).toHaveCount(1)
  await ana.locator('#merge-show').selectOption('')
  await expect(ana.locator('[data-merge-row]')).toHaveCount(4)
  await ana.locator('#merge-q').fill('vouch')
  await expect(ana.locator('[data-merge-row]')).toHaveCount(1)
  await expect(ana).toHaveURL(/q=vouch/)
  await ana.locator('#merge-q').fill('gibt es nicht')
  await expect(ana.locator('[data-merge-no-rows]')).toBeVisible()
  await ana.locator('#merge-q').fill('')
  await expect(ana.locator('[data-merge-row]')).toHaveCount(4)

  // the tree: a row has no choice. It is listed, and it stops the features until she says that it stays open
  await ana.locator('[data-merge-view="target"]').click()
  await expect(ana.locator('[data-merge-nodes="2"]')).toBeVisible()
  await expect(ana.locator('[data-merge-open="1"]')).toContainText('Orders')
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'the tree')
  await ana.locator('[data-merge-make]').click()
  await expect(ana.locator('[data-merge-make-features="2"]')).toBeVisible()
  await expect(ana.locator('[data-merge-make-drops="1"]')).toBeVisible()
  await expect(ana.locator('[data-merge-save]')).toBeDisabled()
  await ana.locator('[data-merge-leave-open] input').check()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.locator('[data-merge-save]').dblclick()
  await expect(dialog(ana)).toHaveCount(0)
  await expect(done(ana)).toContainText('2 features were added.')
  await expect(ana.locator('[data-merge-make]')).toHaveCount(0)
  await expect(ana.locator('[data-merge-node] a')).toHaveCount(2)

  // the open one is chosen later, and its feature takes the place above the basket
  await ana.goBack()
  await row(ana, 'Orders').locator('[data-merge-choose]').click()
  await ana.locator('[data-merge-pick="side:a"] input').check()
  await field(ana, 'specs.productMerge.choose.reason').fill('Mehr Kunden.')
  await save(ana)
  await ana.locator('[data-merge-view="target"]').click()
  await expect(ana.locator('[data-merge-nodes="3"]')).toBeVisible()
  await expect(ana.locator('[data-merge-open]')).toHaveCount(0)
  await ana.locator('[data-merge-make]').click()
  await expect(ana.locator('[data-merge-leave-open]')).toHaveCount(0)
  await save(ana)
  await expect(ana.locator('[data-merge-node] a')).toHaveCount(3)
  await sums(ana, 'a').toBe('2 1 0 1 0')
  await sums(ana, 'b').toBe('1 2 0 0 0')
  const tree = (await client.call('specs.features.tree', { params: { orgId, projectId: shop.id } })).items
  expect(tree.map((n) => n.title).sort()).toEqual(['Basket', 'Orders', 'Vouchers'])
  // a made row keeps its choice; what people know can still be typed
  await ana.locator('[data-merge-view="rows"]').click()
  await expect(row(ana, 'Basket').locator('[data-merge-made]')).toBeVisible()
  await expect(row(ana, 'Basket').locator('[data-merge-choose], [data-merge-split]')).toHaveCount(0)
  await row(ana, 'Basket').locator('[data-merge-edit]').click()
  await expect(field(ana, 'specs.productMerge.row.newName')).toHaveCount(0)
  await ana.keyboard.press('Escape')
  await row(ana, 'Basket').locator('[data-merge-made]').click()
  await expect(ana.locator('main')).toContainText('The basket is emptied every evening.')
  await ana.goBack()

  // the web shop's own list says the same: two kept, one changed for the reason, and a drop that somebody else agrees to
  await ana.locator('[data-merge-side="a"] [data-merge-parity]').click()
  const numbers = ana.locator('[data-parity-numbers="feature"]')
  await expect(numbers).toHaveAttribute('data-kept', '2')
  await expect(numbers).toHaveAttribute('data-changed', '1')
  await expect(ana.locator('[data-parity-waiting]').first()).toBeVisible()
  // that list belongs to the products brought together, and stays
  const planId = new URL(ana.url()).searchParams.get('plan')!
  await expect(client.call('specs.parity.delete', { params: { orgId, projectId: shop.id, planId } })).rejects.toMatchObject({ details: { reason: 'parity_in_merge' } })

  // the switch: everything can be read, and nothing changes
  await setFlag('specs.product_merge', '--deny-org', team.orgSlug)
  await openShown(ana, team, mergeUrl(team), ana.locator('[data-merge-off]'))
  await expect(ana.locator('[data-merge-row]')).toHaveCount(4)
  await expect(ana.locator('[data-merge-choose], [data-merge-start], [data-merge-edit]')).toHaveCount(0)
  await setFlag('specs.product_merge', '--remove-deny-org', team.orgSlug)

  // the owner of the project deletes it: the features stay, and the page of somebody else says that it is gone
  await openShown(ana, team, mergeUrl(team, `?merge=${params.mergeId}`), ana.locator('[data-merge-row]').first())
  await expect(ana.locator('[data-merge-delete]')).toHaveCount(0)
  // each open page asks once more for what is no longer there
  for (const who of [ANA, BEN, VIC]) team.people[who]!.consoleGuard.allow(/status of 404/)
  await client.call('specs.productMerges.delete', { params })
  for (const page of [ana, ben, vic]) await expect(page.locator('[data-merge-gone], [data-merge-none]').first()).toBeVisible()
  expect((await client.call('specs.features.tree', { params: { orgId, projectId: shop.id } })).items).toHaveLength(3)
})
