/**
 * SGN-7 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): a role on a part of a project only.
 *
 * - The way through: a project with the features Shipping (with Parcels under it) and Pricing. Its Owner gives a member
 *   of the organisation Shipping in **Settings › Parts**, by keyboard; the dialog says what the person will see, and
 *   axe finds nothing serious in it. The supplier finds the project with "You work on a part of this project: Shipping",
 *   six tabs, and in the specs, the work items, the features, the search and a text of their own part no trace of
 *   Pricing: a link to it reads "A document you cannot open". Addresses of the rest are the not-found page.
 * - **What can this person see?** lists the same things.
 * - A spec that changes both features is seen by the supplier, and **New spec** says who will see it.
 * - Parcels dragged under Pricing: the question says that the supplier loses it, "Keep it where it is" moves nothing,
 *   and Move closes the supplier's open document of it within seconds.
 * - The part taken away: the supplier's open document closes within seconds, and the project is the not-found page.
 * - The page of the supplier fits 320 px.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { goToProjectTab, openNewSpec, projectTabs } from './support/project-tabs.ts'
import { dragOnto } from './support/drag.ts'
import { clientOf, createProject, expect, isInDepth, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, seedDocument } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'
import { switchOffSystem } from './support/switched-off.ts'

const SUPPLIER = 'member@acme.test'
const CLOSES = { timeout: 15_000 }

const notFound = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const row = (page: Page, name: string) => page.locator(`[data-feature-row="${name}"]`)

interface Shop {
  projectId: string
  features: Record<'shipping' | 'parcels' | 'pricing', string>
}

async function shop(team: SpecsTeam): Promise<Shop> {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  const params = { orgId: team.orgId, projectId: project.id }
  const feature = async (title: string, name: string) => (await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', title, name } })).id
  const features = { shipping: await feature('Shipping', 'shipping'), parcels: await feature('Parcels', 'parcels'), pricing: await feature('Pricing', 'pricing') }
  await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: features.parcels }, body: { parentId: features.shipping } })
  for (const [name, id, item] of [['Ship faster', features.shipping, 'Print the label'], ['Raise prices', features.pricing, 'Secret discount table'], ['Smaller boxes', features.parcels, 'Fold the box']] as const) {
    const spec = await client.call('specs.specs.create', { params, body: { name, type: 'feature', flow: 'requirements-first', features: [id] } })
    await client.call('specs.workItems.create', { params, body: { title: item, specId: spec.id } })
    // SHOP-2 is of the prices
    if (id === features.shipping) await seedDocument(team, spec.documents.find(d => d.kind === 'requirements')!.id, `# Requirements\n\nWhat it costs is in [the price list](../raise-prices/requirements.md) and in [SHOP-2](${stack.web}/o/${team.orgSlug}/specs/SHOP/items/SHOP-2).\n`)
  }
  return { projectId: project.id, features }
}

test('the Owner gives a member the part Shipping; they find no trace of Pricing, a move out of the part asks first and closes it for them, and taking the part away closes their document', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: SUPPLIER, orgRole: 'editor' }])
  const { features } = await shop(team)
  const owner = team.owner.page
  const supplier = team.people[SUPPLIER]!
  const base = specsPaths.project(team.orgSlug, 'SHOP')
  // what is not theirs answers 404, and the browser logs it
  supplier.consoleGuard.allow(/status of 404/)
  supplier.consoleGuard.allow(/WebSocket/)

  // Settings › Parts, empty; the dialog by keyboard
  await openShown(owner, team, `${base}/settings/parts`, owner.locator('[data-parts-empty]'))
  await owner.locator('[data-give-part]').focus()
  await owner.keyboard.press('Enter')
  const give = dialog(owner, 'project-part')
  await expect(give).toBeVisible()
  const name = await personName(team, supplier.userId)
  await give.locator('[data-person-input]').fill(name.slice(0, 5))
  await give.locator(`[data-person-option="${supplier.userId}"]`).click()
  await give.locator('[data-area-role="editor"]').check()
  await give.locator(`[data-area-choice="${features.shipping}"]`).focus()
  await owner.keyboard.press('Space')
  // Parcels goes with it
  await expect(give.locator(`[data-area-choice="${features.parcels}"]`)).toBeChecked()
  await expect(give.locator(`[data-area-choice="${features.parcels}"]`)).toBeDisabled()
  await expect(give.locator(`[data-area-choice="${features.pricing}"]`)).not.toBeChecked()
  await expect(give.locator('[data-area-will-see]')).toContainText('Shipping')
  await expectNoSeriousViolations(owner)
  await give.locator('[data-project-part-save]').click()
  await expect(give).toHaveCount(0)
  const member = owner.locator(`[data-part-member="${supplier.userId}"]`)
  await expect(member.locator('[data-part-role="editor"]')).toBeVisible()
  await expect(member.locator('[data-part-features="1"]')).toContainText('Shipping')
  await expectNoSeriousViolations(owner)

  // the supplier: the project's page says what they have, with the tabs that are about it
  const page = supplier.page
  await openShown(page, team, base, page.locator('[data-project-parts="1"]'))
  await expect(page.locator('[data-project-parts]')).toContainText('Shipping')
  // the six, in the order of the menu, and the map with the parts of the product
  expect((await projectTabs(page)).map(tab => tab.id)).toEqual(['specs', ...((await isInDepth(team)) ? ['design'] : []), 'items', 'tests', 'knowledge', 'ask', 'features'])
  await goToProjectTab(page, 'specs')
  const main = page.getByRole('main')
  await expect(main.getByText('Ship faster').first()).toBeVisible()
  await expect(main.getByText('Smaller boxes').first()).toBeVisible()
  await expect(main).not.toContainText('Raise prices')
  await expect(main).not.toContainText('Pricing')
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 800 })

  await goToProjectTab(page, 'items')
  await expect(main.getByText('Print the label').first()).toBeVisible()
  await expect(main.getByText('Fold the box').first()).toBeVisible()
  await expect(main).not.toContainText('Secret discount table')
  // an item of their own: for one of their specs, since what has none belongs to no part
  await page.locator('[data-new-item-open]').click()
  const item = dialog(page, 'new-work-item')
  await expect(item.locator('[data-new-item-feature] option')).toHaveText([/^(Ship faster|Smaller boxes)$/, /^(Ship faster|Smaller boxes)$/])
  await item.locator('[data-new-item-title]').fill('Weigh the box')
  await item.locator('[data-new-item-create]').click()
  await expect(page).toHaveURL(/\/items\/[A-Z]+-\d+$/)
  await expect(main.getByText('Weigh the box').first()).toBeVisible()
  await goToProjectTab(page, 'features')
  await expect(row(page, 'parcels')).toBeVisible()
  await expect(row(page, 'pricing')).toHaveCount(0)
  await expect(page.locator('[data-new-feature]')).toHaveCount(0)

  // links of their own text to what is outside
  await page.goto(`${base}/s/ship-faster`)
  await expect(editorContent(page)).toContainText('the price list')
  await caretAtEndOf(page, 'What it costs is in')
  await page.keyboard.type(' We print labels.')
  await expect(page.locator('[data-mention-chip="work_item"]')).toContainText(en('specs.areas.closed.item'), CLOSES)
  await openPanel(page, 'design-docs.links')
  await expect(page.getByText(en('specs.areas.closed.document')).first()).toBeVisible()
  await expect(main).not.toContainText('Raise prices')
  await expect(main).not.toContainText('Secret discount table')
  // the versions of their document, without what the document was before Nexgile and the way to the project's history
  await openPanel(page, 'history')
  await expect(page.locator('[data-history-current]')).toBeVisible()
  await expect(page.locator('[data-past-versions], [data-project-history-link], [data-specs-problem]')).toHaveCount(0)
  // a test case of their part, without its runs, which are of the whole project
  const labels = await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId: (await projectOf(team)).id }, query: { q: 'Print the label' } })
  await clientOf(team).call('specs.testCases.create', { params: { orgId: team.orgId, projectId: (await projectOf(team)).id }, body: { title: 'The label is printed', steps: [{ action: 'Print the label', expected: 'A label with the address' }], workItems: [labels.items[0]!.id] } })
  await page.goto(`${base}/tests/cases/1`)
  await expect(page.locator('[data-case-discussion]')).toBeVisible()
  await expect(page.locator('[data-case-runs], [data-specs-problem], [data-tests-problem]')).toHaveCount(0)
  // the rest is not there
  for (const path of ['features/pricing', 's/raise-prices', 'settings/parts', 'history']) {
    await page.goto(`${base}/${path}`)
    await expect(notFound(page)).toBeVisible()
  }
  // a page of the whole project is closed to them, and the way back is the project that they know
  await page.goto(`${base}/open-points`)
  await expect(notFound(page)).toBeVisible()
  await page.locator('[data-page-home]').click()
  await expect(page).toHaveURL(new RegExp(`${base}$`))
  await expect(page.locator('[data-page-home]')).toHaveCount(0)

  // What can this person see?
  await member.locator('[data-part-sees]').click()
  const sees = dialog(owner, 'person-sees')
  await expect(sees.locator('[data-person-sees="areas"]')).toBeVisible()
  await expect(sees.locator('[data-sees="specs"]')).toHaveAttribute('data-count', '2')
  await expect(sees.locator('[data-sees="specs"]')).toContainText('Ship faster')
  await expect(sees).not.toContainText('Raise prices')
  await expectNoSeriousViolations(owner)
  await owner.keyboard.press('Escape')
  await expect(sees).toHaveCount(0)
  await expect(member.locator('[data-part-sees]')).toBeFocused()

  // the supplier has Parcels open; its feature is dragged under Pricing
  await page.goto(`${base}/features/parcels`)
  await expect(editorContent(page)).toBeVisible()
  await openShown(owner, team, `${base}/features`, row(owner, 'parcels'))
  await dragOnto(row(owner, 'parcels'), row(owner, 'pricing'))
  const move = dialog(owner, 'move-feature')
  await expect(move.locator('[data-part-readers="lose"]')).toContainText(name)
  await expect(move.locator('[data-part-readers="gain"]')).toHaveCount(0)
  await expectNoSeriousViolations(owner)
  await move.locator('[data-move-feature-cancel]').click()
  await expect(move).toHaveCount(0)
  await expect(row(owner, 'parcels')).toHaveAttribute('data-level', '2')
  await expect(editorContent(page)).toBeVisible()
  await dragOnto(row(owner, 'parcels'), row(owner, 'pricing'))
  await move.locator('[data-move-feature-confirm]').click()
  await expect(notFound(page)).toBeVisible(CLOSES)

  // the same of a spec that is open, also when the project's events do not come through at that moment
  const pallets = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: (await projectOf(team)).id }, body: { kind: 'feature', title: 'Pallets', name: 'pallets' } })
  await clientOf(team).call('specs.features.move', { params: { orgId: team.orgId, documentId: pallets.id }, body: { parentId: features.shipping } })
  await clientOf(team).call('specs.specs.create', { params: { orgId: team.orgId, projectId: (await projectOf(team)).id }, body: { name: 'Stack them', type: 'feature', flow: 'requirements-first', features: [pallets.id] } })
  await page.route(/\/spec-projects\/[^/]+\/events/, (route) => route.abort())
  supplier.consoleGuard.allow(/net::ERR_FAILED/)
  await page.goto(`${base}/s/stack-them`)
  await expect(editorContent(page)).toBeVisible()
  await expect(page.locator('[data-collab-status="synced"]')).toBeVisible()
  await clientOf(team).call('specs.features.move', { params: { orgId: team.orgId, documentId: pallets.id }, body: { parentId: features.pricing } })
  await expect(notFound(page)).toBeVisible(CLOSES)
  await page.unroute(/\/spec-projects\/[^/]+\/events/)

  // New spec says who will see one that changes both features, and they do
  await openShown(owner, team, `${base}/requirements`, owner.locator('[data-new-spec]').first())
  await openNewSpec(owner)
  const fresh = dialog(owner, 'new-spec')
  await fresh.locator('[data-feature-choice="shipping"]').check()
  await fresh.locator('[data-feature-choice="pricing"]').check()
  await expect(fresh.locator('[data-spec-readers]')).toContainText(name)
  await owner.keyboard.press('Escape')
  await clientOf(team).call('specs.specs.create', { params: { orgId: team.orgId, projectId: (await projectOf(team)).id }, body: { name: 'Pay on delivery', type: 'feature', flow: 'requirements-first', features: [features.shipping, features.pricing] } })
  await page.goto(`${base}/s/pay-on-delivery`)
  await expect(editorContent(page)).toBeVisible()
  await expect(main).not.toContainText('Pricing')

  // #2550: the system of the project is switched off: they read since when as everybody does, and not what took its place
  const next = await createProject(team, { name: 'Next shop', key: 'NEXT', visibility: 'private' })
  const openAgain = await switchOffSystem(team.orgId, (await projectOf(team)).id, next.id)
  for (const path of ['', '/s/pay-on-delivery']) {
    await page.goto(`${base}${path}`)
    await expect(page.locator('[data-switched-off="2026-12-01"]')).toContainText('Switched off on Dec 1, 2026.')
  }
  await openAgain()

  // the part is taken away: their open document closes, and the project is gone for them
  await openShown(owner, team, `${base}/settings/parts`, member)
  await member.locator('[data-part-remove]').click()
  await dialog(owner, 'remove-project-part').getByRole('button', { name: en('specs.areas.remove'), exact: true }).click()
  await expect(owner.locator('[data-parts-empty]')).toBeVisible()
  await expect(notFound(page)).toBeVisible(CLOSES)
  await page.goto(base)
  await expect(notFound(page)).toBeVisible()
})

async function personName(team: SpecsTeam, userId: string): Promise<string> {
  const { items } = await clientOf(team).call('orgs.members.list', { params: { orgId: team.orgId }, query: { limit: 100 } })
  const name = items.find(m => m.userId === userId)?.displayName
  if (!name) throw new Error(`no display name for ${userId}`)
  return name
}

const projectOf = (team: SpecsTeam) => clientOf(team).call('specs.projects.getByKey', { params: { orgId: team.orgId, key: 'SHOP' } })
