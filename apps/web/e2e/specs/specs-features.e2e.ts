/**
 * DOC-1's feature documents in the web app (DOC-1.3), on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`).
 *
 * - The way through (the story's criteria 1, 3, 5 and 7): an Editor opens the **Features** tab (empty), creates
 *   "Checkout" in **New feature** (the name follows the title; a double click makes one; a title in another script
 *   alone gives no name and says so; a taken name is said under the name), opens it in the editor with its file
 *   `.nexgile/features/checkout.md`, and its **Changes** tab says no spec changes it yet. **New spec** offers the
 *   project's features: "Saved cards" (Quick Spec) is linked to Checkout there, and the spec's header shows it with
 *   Edit, which adds a second feature; a feature deleted while Edit is open is said and no longer offered, and Save
 *   keeps the others. The spec's work item is made Done through the API: the spec is finished, and each
 *   feature's Changes tab lists "Saved cards" as finished with its date. This organisation has no AI connection, so
 *   the update is **not updated automatically** with the reason the agent gave (the story's fifth criterion's wording;
 *   the switch itself is tested in platform-api, `feature-updates.integration.ts`). A Viewer reads the Features tab, the
 *   feature and its Changes tab without New feature, Rename, Delete or Edit, the API refuses them, and the list and the
 *   feature fit 320 px; an Owner deletes a feature the Viewer has open, who is told it is gone. axe on the tab, the
 *   dialog, the Changes tab and the spec header; New feature by keyboard gives the focus back on Escape.
 * - DOC-2.2, the feature tree (the story DOC-2's criteria): "Saved cards" dragged onto "Checkout" goes under it, for
 *   Mia (another person with the page open) within a second; Alt+Left and Alt+Right take it out and back; a reload
 *   keeps it; Checkout dragged onto its own sub-feature is refused with a sentence; the toolbar's Up button; two quick
 *   moves on a slow network both land, in order, and a failed one goes back with the reason; A-Z and Recently edited
 *   list every feature at one level and the filter (another script, any case) narrows all three, kept in the address
 *   through a reload; Eddie's comment thread is unread for Mia only and opening it clears the mark; Checkout's specs
 *   are under it, open first; a deleted feature leaves Mia's tree at once; a Viewer has no moves and Alt+Right says
 *   why; 320 px; axe; the navigator beside a feature and a spec, and in a disclosure on a narrower window.
 * - With runner containers only (`NEXGILE_DEV_RUNNERS=provider`): the organisation's shared AI connection is the
 *   scripted model, which answers the feature update's prompt with the feature and one new line; the Changes tab says
 *   the agent suggested a change and the Suggestions tab lists it, from the agent.
 *
 * The repository round trip (`.nexgile/features/<name>.md` out and back in) is tested in platform-api
 * (`src/specs/repo-sync/__tests__/apply.integration.ts`).
 */
import type { Page } from '@playwright/test'
import type { FeatureChange } from '@nexgile/platform-client'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { expectOpenTab, goToProjectTab } from './support/project-tabs.ts'
import { dragOnto } from './support/drag.ts'
import { expectFile } from './support/facts.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { isNewPage, openPanel, showTab, SIDE_PANEL } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

const featuresPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/features`
const featurePage = (team: SpecsTeam, key: string, name: string) => `${featuresPage(team, key)}/${name}`
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

async function features(team: SpecsTeam, projectId: string) {
  return (await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId }, query: { kind: 'feature' } })).items
}

async function changesOf(team: SpecsTeam, documentId: string): Promise<FeatureChange[]> {
  return (await clientOf(team).call('specs.features.changes', { params: { orgId: team.orgId, documentId } })).items
}

async function openFeature(page: Page, team: SpecsTeam, key: string, name: string): Promise<void> {
  await page.goto(featurePage(team, key, name))
  await expect(page.locator(`[data-project-doc="${name}"]`)).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

const change = (page: Page, slug: string) => page.locator(`[data-feature-change="${slug}"]`)

/** "Dec 19, 2026" as the page writes a date (its language, its time zone). */
async function pageDate(page: Page, iso: string): Promise<string> {
  return page.evaluate((at) => new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(at)), iso)
}

/** The spec's work item, made and then Done through the API as `as`: the Quick Spec is finished. */
async function finishSpec(team: SpecsTeam, projectId: string, specId: string, as: Page): Promise<void> {
  const client = clientOf(team, as)
  const item = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId }, body: { title: 'Store the card token', specId, status: 'ready' } })
  await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: item.key }, body: { version: item.version, status: 'done' } })
}

async function specIdOf(team: SpecsTeam, projectId: string, slug: string): Promise<string> {
  const page = await clientOf(team).call('specs.specs.list', { params: { orgId: team.orgId, projectId } })
  const spec = page.items.find((s) => s.slug === slug)
  if (!spec) throw new Error(`no spec ${slug}`)
  return spec.id
}

test('an Editor creates "Checkout", links "Saved cards" to it in New spec, finishes the spec; the Changes tab lists it as finished and not updated automatically; a Viewer reads it all', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  // the Features tab from the project's tabs: empty, with New feature
  await editor.goto(specsPaths.project(team.orgSlug, 'SHOP'))
  await goToProjectTab(editor, 'features')
  await expect(editor).toHaveURL(/\/specs\/SHOP\/features$/)
  await expectOpenTab(editor, 'features')
  await expect(editor.locator('[data-features-empty]')).toContainText(en('specs.features.page.emptyCreate'))
  await expectNoSeriousViolations(editor)

  // New feature by keyboard: the title has the focus; Escape gives it back to New feature
  await editor.locator('[data-new-feature]').focus()
  await editor.keyboard.press('Enter')
  const dialog = editor.locator('[data-settings-dialog="new-feature"]')
  await expect(dialog.locator('[data-feature-title-input="new"]')).toBeFocused()
  await editor.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(editor.locator('[data-new-feature]')).toBeFocused()

  // a title in another script alone gives no name: Create says so under the name, and nothing is made
  await editor.locator('[data-new-feature]').click()
  await dialog.locator('[data-feature-title-input="new"]').fill('支払い')
  await expect(dialog.locator('[data-feature-name-input="new"]')).toHaveValue('')
  await dialog.locator('[data-create-feature]').click()
  await expect(dialog.locator('[data-feature-name-error]')).toHaveText(en('specs.productDocs.new.nameRequired'))
  expect(await features(team, project.id)).toEqual([])

  // the name follows the title and says its file; a double click makes one feature, which opens in the editor
  await dialog.locator('[data-feature-title-input="new"]').fill('Checkout')
  await expect(dialog.locator('[data-feature-name-input="new"]')).toHaveValue('checkout')
  await expect(dialog).toContainText('.nexgile/features/checkout.md')
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="new-feature"]' })
  await dialog.locator('[data-create-feature]').dblclick()
  await expect(editor).toHaveURL(/\/specs\/SHOP\/features\/checkout$/)
  await expect(editor.locator('[data-project-doc="checkout"]')).toHaveAttribute('data-project-doc-kind', 'feature')
  await expectFile(editor, 'checkout', '.nexgile/features/checkout.md')
  await expectOpenTab(editor, 'features')
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  const made = await features(team, project.id)
  expect(made.map((f) => ({ name: f.name, title: f.title }))).toEqual([{ name: 'checkout', title: 'Checkout' }])
  const checkout = made[0]!

  // its Changes tab: no spec changes it yet
  await openPanel(editor, 'feature-changes')
  await expect(editor.locator('[data-feature-changes-empty]')).toHaveText(en('specs.features.changes.none'))

  // a second feature with an emoji and another script in its title; the same name again is refused under the name
  // (the browser logs the 409 of that create)
  team.people[EDITOR]!.consoleGuard.allow(/\/spec-projects\/[^/]+\/documents$/)
  await editor.goto(featuresPage(team, 'SHOP'))
  await editor.locator('[data-new-feature]').click()
  await dialog.locator('[data-feature-title-input="new"]').fill('Checkout')
  await dialog.locator('[data-create-feature]').click()
  await expect(dialog.locator('[data-feature-name-error]')).toHaveText(en('specs.features.errors.nameTaken'))
  await dialog.locator('[data-feature-title-input="new"]').fill('Payments 💳 支払い')
  await expect(dialog.locator('[data-feature-name-input="new"]')).toHaveValue('payments')
  await dialog.locator('[data-create-feature]').click()
  await expect(editor).toHaveURL(/\/specs\/SHOP\/features\/payments$/)
  await editor.goto(featuresPage(team, 'SHOP'))
  await expect(editor.locator('[data-features-list="2"]')).toBeVisible()
  await expect(editor.locator('[data-feature-row="payments"] a')).toHaveText('Payments 💳 支払い')
  // an Editor renames; deleting is an Admin's
  await expect(editor.locator('[data-feature-rename]')).toBeVisible()
  await expect(editor.locator('[data-feature-delete]')).toHaveCount(0)
  await expectNoSeriousViolations(editor)
  const payments = (await features(team, project.id)).find((f) => f.name === 'payments')!

  // New spec offers the project's features: "Saved cards", Quick Spec, changes Checkout
  await goToProjectTab(editor, 'specs')
  // an empty project of the new screens says what a requirement page is, and has its own word for it
  await editor.getByRole('button', { name: en('specs.project.specs.newSpec') }).or(editor.getByRole('button', { name: en('specs.help.empty.requirements.write') })).click()
  const newSpec = editor.locator('[data-settings-dialog="new-spec"]')
  await newSpec.getByLabel(en('specs.project.newSpec.name'), { exact: true }).fill('Saved cards')
  await newSpec.getByRole('radio', { name: new RegExp(`^${escape(en('specs.flow.quick'))}`) }).click()
  const picker = newSpec.locator('[data-feature-picker="2"]')
  await expect(picker).toContainText(en('specs.project.newSpec.featuresHint'))
  await picker.locator('[data-feature-choice="checkout"]').check()
  await expect(picker.locator('[data-feature-picker-count="1"]')).toBeVisible()
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="new-spec"]' })
  await newSpec.getByRole('button', { name: en('specs.project.newSpec.create') }).click()
  await expect(editor).toHaveURL(new RegExp(`${escape(specsPaths.spec(team.orgSlug, 'SHOP', 'saved-cards'))}`))
  const specId = await specIdOf(team, project.id, 'saved-cards')

  // the spec's header: Checkout, and Edit adds Payments
  const header = editor.locator('[data-spec-features-field]')
  await expect(header.locator('[data-spec-feature="checkout"]')).toHaveText('Checkout')
  await expect(header.locator('[data-spec-feature]')).toHaveCount(1)
  await showTab(editor, 'connections') // on the new screens they stand there, not in a header
  await expectNoSeriousViolations(editor, { include: '[data-spec-features-field]' })
  await header.locator('[data-spec-features-edit]').click()
  const edit = editor.locator('[data-settings-dialog="spec-features"]')
  await expect(edit.locator('[data-feature-choice="checkout"]')).toBeChecked()
  await edit.locator('[data-feature-choice="payments"]').check()
  await edit.locator('[data-spec-features-save]').click()
  await expect(edit).toHaveCount(0)
  await expect(header.locator('[data-spec-feature]')).toHaveCount(2)
  const linked = await clientOf(team).call('specs.features.ofSpec', { params: { orgId: team.orgId, specId } })
  expect(linked.items.map((f) => f.name).sort()).toEqual(['checkout', 'payments'])

  // a feature deleted while Edit is open (the Owner, in another tab): Save says so, it is no longer offered, and the
  // next Save keeps the others (the browser logs the 404 of the first)
  team.people[EDITOR]!.consoleGuard.allow(/\/specs\/[^/]+\/features$/)
  const search = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: 'search', title: 'Search' } })
  await header.locator('[data-spec-features-edit]').click()
  await edit.locator('[data-feature-choice="search"]').check()
  await clientOf(team).call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: search.id } })
  await edit.locator('[data-spec-features-save]').click()
  await expect(edit).toContainText(en('specs.features.errors.featureGone'))
  await expect(edit.locator('[data-feature-choice="search"]')).toHaveCount(0)
  await expect(edit.locator('[data-feature-choice="checkout"]')).toBeChecked()
  await edit.locator('[data-spec-features-save]').click()
  await expect(edit).toHaveCount(0)
  await expect(header.locator('[data-spec-feature]')).toHaveCount(2)

  // before the finish: open, with no work items
  await openFeature(editor, team, 'SHOP', 'checkout')
  await openPanel(editor, 'feature-changes')
  await expect(change(editor, 'saved-cards')).toHaveAttribute('data-change-state', 'open')
  await expect(change(editor, 'saved-cards').locator('[data-change-state-line]')).toHaveText(en('specs.features.changes.openNoItems'))

  // the work item Done through the API: the spec is finished; no AI connection, so each feature is not updated
  await finishSpec(team, project.id, specId, editor)
  for (const doc of [checkout, payments]) {
    await expect.poll(async () => (await changesOf(team, doc.id))[0]?.update.state, { timeout: 60_000, message: `${doc.name}'s update` }).toBe('not_updated')
  }
  const [row] = await changesOf(team, checkout.id)
  expect(row).toMatchObject({ slug: 'saved-cards', state: 'finished', update: { state: 'not_updated', reason: 'no_ai_connection' } })
  const finishedOn = en('specs.features.changes.finishedOn', { date: await pageDate(editor, row!.finishedAt!) })
  const notUpdated = `${en('specs.features.changes.update.notUpdated')} ${en('specs.agent.errors.noAiConnection')}`
  // the open tab follows: the project's events, or its read every 15 seconds while the update is pending
  await expect(change(editor, 'saved-cards')).toHaveAttribute('data-update-state', 'not_updated', { timeout: 45_000 })
  await expect(change(editor, 'saved-cards').locator('[data-change-state-line]')).toHaveText(finishedOn)
  await expect(change(editor, 'saved-cards').locator('[data-update-line]')).toHaveText(notUpdated)
  await expect(change(editor, 'saved-cards').locator('[data-feature-change-link]')).toHaveAttribute('href', specsPaths.spec(team.orgSlug, 'SHOP', 'saved-cards'))
  await expectNoSeriousViolations(editor, { include: SIDE_PANEL })

  // a Viewer: the list without New feature, Rename or Delete; the API refuses them
  await viewer.goto(featuresPage(team, 'SHOP'))
  await expect(viewer.locator('[data-features-list="2"]')).toBeVisible()
  await expect(viewer.locator('[data-new-feature], [data-feature-rename], [data-feature-delete]')).toHaveCount(0)
  const refused = await clientOf(team, viewer).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: 'search', title: 'Search' } }).then(() => 'made', (error: { status?: number }) => error.status)
  expect(refused).toBe(403)
  const refusedLink = await clientOf(team, viewer).call('specs.features.setForSpec', { params: { orgId: team.orgId, specId }, body: { documentIds: [] } }).then(() => 'changed', (error: { status?: number }) => error.status)
  expect(refusedLink).toBe(403)
  // the list at 320 px
  await viewer.setViewportSize({ width: 320, height: 800 })
  await expect(viewer.locator('[data-feature-row="checkout"]')).toBeVisible()
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true)
  await viewer.setViewportSize({ width: 1280, height: 800 })
  // the feature read-only, and its Changes tab
  await openFeature(viewer, team, 'SHOP', 'checkout')
  await openPanel(viewer, 'feature-changes')
  await expect(change(viewer, 'saved-cards').locator('[data-change-state-line]')).toHaveText(finishedOn)
  await expect(change(viewer, 'saved-cards').locator('[data-update-line]')).toHaveText(notUpdated)
  await expect(viewer.locator('[data-feature-changes] button')).toHaveCount(0)
  // the spec's header without Edit
  await viewer.goto(specsPaths.spec(team.orgSlug, 'SHOP', 'saved-cards'))
  await expect(viewer.locator('[data-spec-features-field] [data-spec-feature]')).toHaveCount(2)
  await expect(viewer.locator('[data-spec-features-edit]')).toHaveCount(0)
  await showTab(viewer, 'connections')
  // a feature's link in the header opens the feature
  await viewer.locator('[data-spec-feature="payments"]').click()
  await expect(viewer).toHaveURL(/\/specs\/SHOP\/features\/payments$/)
  await expect(viewer.locator('[data-project-doc="payments"]')).toBeVisible()

  // the Owner deletes Payments from the Features tab after the question; the Viewer, who has it open, is told it is
  // gone without a reload, and the spec's header no longer lists it. The Viewer's open page reads Payments' links,
  // mentions, changes, places, comments and marks again on the project's event, and the room's close that says it is gone can come
  // after those reads: they answer 404, which the browser logs
  team.people[VIEWER]!.consoleGuard.allow(new RegExp(`/documents/${payments.id}/(links|mentions|changes|places|retirement|restricted-sources|comment-threads\\?[^/]*)$`))
  const owner = team.owner.page
  await owner.goto(featuresPage(team, 'SHOP'))
  await owner.locator('[data-feature-row="payments"]').focus()
  await owner.locator('[data-feature-delete]').click()
  const remove = owner.locator('[data-settings-dialog="delete-feature"]')
  await expect(remove).toContainText(en('specs.features.delete.question', { title: 'Payments 💳 支払い' }))
  await remove.locator('[data-delete-feature-confirm]').click()
  await expect(owner.locator('[data-feature-row="payments"]')).toHaveCount(0)
  // Delete is off with nothing selected: the focus is back in the tree
  await expect(owner.locator('[data-feature-row="checkout"]')).toBeFocused()
  await expect(viewer.locator('[data-project-doc]')).toHaveCount(0, { timeout: 20_000 })
  await viewer.goto(specsPaths.spec(team.orgSlug, 'SHOP', 'saved-cards'))
  await expect(viewer.locator('[data-spec-features-field] [data-spec-feature]')).toHaveCount(1)
})

const MIA = 'member@acme.test'

const row = (page: Page, name: string) => page.locator(`[data-feature-row="${name}"]`)
const status = (page: Page) => page.locator('[data-features-list] [data-feature-tree-announcement]')
/** The feature rows of the page's tree, in the order shown, as `name@level`. */
const shownRows = (page: Page, scope = '[data-features-list]') => page.locator(`${scope} [data-feature-row]`).evaluateAll((rows) => rows.map((r) => `${r.getAttribute('data-feature-row')}@${r.getAttribute('aria-level')}`))

/** The tree as the server has it, as `name@level`. */
async function treeOf(team: SpecsTeam, projectId: string): Promise<string[]> {
  return (await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId } })).items.map((n) => `${n.name}@${n.level}`)
}

test('DOC-2.2: the feature tree: drag and Alt+arrows nest "Saved cards" under "Checkout" for everyone at once, a move under its own sub-feature is refused with a sentence, the three views and the filter, the unread mark for Mia only, the specs under their feature, the navigator beside a feature and a spec', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: MIA, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Tree', key: 'TREE' })
  for (const [email, role] of [[EDITOR, 'editor'], [MIA, 'editor'], [VIEWER, 'viewer']] as const) await addProjectMember(team, project.id, email, role)
  const editor = team.people[EDITOR]!.page
  const mia = team.people[MIA]!.page
  const viewer = team.people[VIEWER]!.page
  const owner = team.owner.page
  const client = clientOf(team)
  const make = (name: string, title: string) => client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name, title } })
  const checkout = await make('checkout', 'Checkout')
  await make('saved-cards', 'Saved cards')
  await make('search', 'Search')
  await make('wallet', 'Wallet 👛 ウォレット')
  // two specs change Checkout: Apple Pay finished, Pay by link open (made after it, so open first is the tree's order)
  const applePay = await client.call('specs.specs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Apple Pay', type: 'feature', flow: 'quick', features: [checkout.id] } })
  await finishSpec(team, project.id, applePay.id, owner)
  await expect.poll(async () => (await client.call('specs.features.tree', { params: { orgId: team.orgId, projectId: project.id } })).items[0]?.specs[0]?.state, { timeout: 30_000 }).toBe('finished')
  const payByLink = await client.call('specs.specs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Pay by link', type: 'feature', flow: 'quick', features: [checkout.id] } })
  // Eddie comments on Checkout and the Owner has read it: unread for Mia (and the Viewer), not for Eddie or the Owner
  const thread = await clientOf(team, editor).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: checkout.id }, body: { anchor: { type: 'document' }, body: 'Should saved cards live here? 💳' } })
  await client.call('specs.comments.markRead', { params: { orgId: team.orgId, threadId: thread.id } })
  expect(await treeOf(team, project.id)).toEqual(['checkout@1', 'saved-cards@1', 'search@1', 'wallet@1'])

  // Mia has the Features page open (the live update); the unread mark is hers
  await mia.goto(featuresPage(team, 'TREE'))
  await expect(row(mia, 'checkout')).toHaveAttribute('data-unread', '1')
  await expect(row(mia, 'checkout')).toHaveAccessibleName(`Checkout ${en('specs.features.tree.marks', { marks: en('specs.features.tree.unread_one', { count: 1 }) })}`)
  await expect(row(mia, 'checkout').locator('[data-unread-mark="1"]')).toBeVisible()
  for (const page of [editor, owner]) {
    await page.goto(featuresPage(team, 'TREE'))
    await expect(row(page, 'checkout')).toBeVisible()
    await expect(row(page, 'checkout')).not.toHaveAttribute('data-unread', /.*/)
  }

  // the specs under Checkout, open first, each saying its state; levels and positions for a screen reader
  await expect(editor.locator('[data-features-list] [data-spec-row]')).toHaveCount(2)
  expect(await editor.locator('[data-features-list] [data-spec-row]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-spec-row')))).toEqual(['pay-by-link', 'apple-pay'])
  await expect(editor.locator('[data-spec-row="pay-by-link"]')).toHaveAccessibleName(`Pay by link ${en('specs.features.tree.marks', { marks: en('specs.features.tree.specState', { state: en('specs.features.tree.open') }) })}`)
  await expect(editor.locator('[data-spec-row="apple-pay"] [data-spec-state="finished"]')).toBeVisible()
  await expect(row(editor, 'checkout')).toHaveAttribute('aria-level', '1')
  await expect(row(editor, 'checkout')).toHaveAttribute('aria-posinset', '1')
  await expect(row(editor, 'checkout')).toHaveAttribute('aria-setsize', '4')
  await expect(row(editor, 'checkout')).toHaveAttribute('aria-expanded', 'true')
  await expect(editor.locator('[data-spec-row="pay-by-link"]')).toHaveAttribute('aria-level', '2')
  await expectNoSeriousViolations(editor)

  // drag "Saved cards" onto the middle of "Checkout": it goes under it, for Mia within a second (the event stream)
  const moved = () => editor.waitForResponse((r) => r.url().endsWith('/position') && r.request().method() === 'PATCH' && r.status() === 200)
  let answered = moved()
  await dragOnto(row(editor, 'saved-cards'), row(editor, 'checkout'))
  await answered
  const under = en('specs.features.tree.movedUnder', { title: 'Saved cards', parent: 'Checkout', level: 2, position: 1, count: 1 })
  await expect(status(editor)).toHaveText(under)
  await expect(status(editor)).toHaveAttribute('data-feature-tree-announcement', 'moved')
  await expect(row(mia, 'saved-cards')).toHaveAttribute('aria-level', '2', { timeout: 1_000 })
  expect(await shownRows(mia)).toEqual(['checkout@1', 'saved-cards@2', 'search@1', 'wallet@1'])
  expect(await treeOf(team, project.id)).toEqual(['checkout@1', 'saved-cards@2', 'search@1', 'wallet@1'])
  // the order survives a reload
  await editor.reload()
  await expect(row(editor, 'saved-cards')).toHaveAttribute('aria-level', '2')
  expect(await shownRows(editor)).toEqual(['checkout@1', 'saved-cards@2', 'search@1', 'wallet@1'])

  // the keyboard: Alt+Left takes it out again (after Checkout), Alt+Right puts it back under Checkout
  await row(editor, 'saved-cards').focus()
  await expect(editor.locator('[data-feature-selected]')).toHaveText(en('specs.features.page.selected', { title: 'Saved cards' }))
  answered = moved()
  await editor.keyboard.press('Alt+ArrowLeft')
  await answered
  await expect(status(editor)).toHaveText(en('specs.features.tree.movedTop', { title: 'Saved cards', position: 2, count: 4 }))
  await expect(row(mia, 'saved-cards')).toHaveAttribute('aria-level', '1', { timeout: 1_000 })
  await expect(row(editor, 'saved-cards')).toBeFocused()
  answered = moved()
  await editor.keyboard.press('Alt+ArrowRight')
  await answered
  await expect(status(editor)).toHaveText(under)
  await expect(row(editor, 'saved-cards')).toBeFocused()
  await expect(row(mia, 'saved-cards')).toHaveAttribute('aria-level', '2', { timeout: 1_000 })
  expect(await treeOf(team, project.id)).toEqual(['checkout@1', 'saved-cards@2', 'search@1', 'wallet@1'])
  // a move with nowhere to go says why and asks nothing of the server
  await editor.keyboard.press('Alt+ArrowUp')
  await expect(status(editor)).toHaveText(en('specs.features.tree.refused.first', { title: 'Saved cards' }))
  await expect(status(editor)).toHaveAttribute('data-feature-tree-announcement', 'refused')
  // the arrows go through the rows; Left goes to the parent
  await editor.keyboard.press('ArrowLeft')
  await expect(row(editor, 'checkout')).toBeFocused()

  // Checkout dragged onto its own sub-feature: refused with a sentence, and nothing moves
  await dragOnto(row(editor, 'checkout'), row(editor, 'saved-cards'))
  await expect(status(editor)).toHaveText(en('specs.features.tree.refused.cycle'))
  await expect(status(editor)).toHaveAttribute('data-feature-tree-announcement', 'refused')
  expect(await treeOf(team, project.id)).toEqual(['checkout@1', 'saved-cards@2', 'search@1', 'wallet@1'])

  // the toolbar's buttons move the selected feature without a drag or a key: Wallet goes up, before Search
  await row(editor, 'wallet').focus()
  answered = moved()
  await editor.locator('[data-feature-move="ArrowUp"]').click()
  await answered
  await expect(status(editor)).toHaveText(en('specs.features.tree.movedTop', { title: 'Wallet 👛 ウォレット', position: 2, count: 3 }))
  await expect(editor.locator('[data-feature-move="ArrowUp"]')).toBeFocused()
  expect(await treeOf(team, project.id)).toEqual(['checkout@1', 'saved-cards@2', 'wallet@1', 'search@1'])
  await expectNoSeriousViolations(editor)

  // a slow network: two quick Alt+Up show at once and are both made, in order; a failed move puts the row back and
  // says so (the browser logs the 500)
  await editor.route('**/position', async (r) => {
    await new Promise((done) => setTimeout(done, 1_000))
    await r.continue()
  })
  await row(editor, 'search').focus()
  await editor.keyboard.press('Alt+ArrowUp')
  await editor.keyboard.press('Alt+ArrowUp')
  await expect.poll(() => shownRows(editor), { timeout: 900 }).toEqual(['search@1', 'checkout@1', 'saved-cards@2', 'wallet@1'])
  await expect.poll(() => treeOf(team, project.id), { timeout: 10_000 }).toEqual(['search@1', 'checkout@1', 'saved-cards@2', 'wallet@1'])
  await editor.unroute('**/position')
  team.people[EDITOR]!.consoleGuard.allow(/\/position$/)
  await editor.route('**/position', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'req-e2e' } }) }))
  await editor.keyboard.press('Alt+ArrowDown')
  await expect(status(editor)).toHaveText(en('specs.project.errors.unexpectedWithId', { requestId: 'req-e2e' }))
  await expect.poll(() => shownRows(editor)).toEqual(['search@1', 'checkout@1', 'saved-cards@2', 'wallet@1'])
  await expect(row(editor, 'search')).toBeFocused()
  await editor.unroute('**/position')

  // the views: A-Z and Recently edited list every feature at the first level, without moves; the filter narrows all
  // three, the Tree view keeping a match's parents; the address keeps both through a reload
  await editor.locator('label:has([data-feature-view="az"])').click()
  await expect(editor.locator('[data-feature-tree="az"]')).toBeVisible()
  expect(await shownRows(editor)).toEqual(['checkout@1', 'saved-cards@1', 'search@1', 'wallet@1'])
  await expect(editor.locator('[data-feature-move]')).toHaveCount(0)
  // each feature keeps its specs under it
  await expect(editor.locator('[data-features-list] [data-spec-row][aria-level="2"]')).toHaveCount(2)
  await editor.locator('label:has([data-feature-view="recent"])').click()
  await expect(editor.locator('[data-feature-tree="recent"]')).toBeVisible()
  expect((await shownRows(editor)).sort()).toEqual(['checkout@1', 'saved-cards@1', 'search@1', 'wallet@1'])
  await editor.locator('[data-feature-filter]').fill('ウォレット')
  expect(await shownRows(editor)).toEqual(['wallet@1'])
  await expect(editor).toHaveURL(/\?view=recent&q=%E3%82%A6/)
  await editor.reload()
  await expect(editor.locator('[data-feature-tree="recent"]')).toBeVisible()
  await expect(editor.locator('[data-feature-filter]')).toHaveValue('ウォレット')
  expect(await shownRows(editor)).toEqual(['wallet@1'])
  await editor.locator('label:has([data-feature-view="az"])').click()
  expect(await shownRows(editor)).toEqual(['wallet@1'])
  await editor.locator('[data-feature-filter]').fill('SAVED')
  expect(await shownRows(editor)).toEqual(['saved-cards@1'])
  await editor.locator('label:has([data-feature-view="tree"])').click()
  expect(await shownRows(editor)).toEqual(['checkout@1', 'saved-cards@2'])
  await editor.locator('[data-feature-filter]').fill('zzz')
  await expect(editor.locator('[data-features-no-match]')).toHaveText(en('specs.features.tree.noMatch', { filter: 'zzz' }))
  await editor.locator('[data-feature-filter]').fill('')
  await expect(editor).toHaveURL(/\/specs\/TREE\/features$/)
  expect(await shownRows(editor)).toHaveLength(4)

  // a feature deleted by the Owner leaves the trees open elsewhere at once (its delete is on the event stream)
  const extra = await make('old-idea', 'Old idea')
  await expect(row(mia, 'old-idea')).toBeVisible({ timeout: 5_000 })
  await client.call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: extra.id } })
  await expect(row(mia, 'old-idea')).toHaveCount(0, { timeout: 2_000 })

  // a Viewer reads the tree: no drag, no move buttons, and Alt+Right says why; the API refuses the move
  await viewer.goto(featuresPage(team, 'TREE'))
  await expect(row(viewer, 'search')).toBeVisible()
  await expect(viewer.locator('[draggable="true"], [data-feature-move], [data-feature-actions]')).toHaveCount(0)
  await row(viewer, 'search').focus()
  await viewer.keyboard.press('Alt+ArrowRight')
  await expect(status(viewer)).toHaveText(en('specs.features.tree.refused.readOnly'))
  const refused = await clientOf(team, viewer).call('specs.features.move', { params: { orgId: team.orgId, documentId: checkout.id }, body: { parentId: null } }).then(() => 'moved', (error: { status?: number }) => error.status)
  expect(refused).toBe(403)
  // the tree at 320 px
  await viewer.setViewportSize({ width: 320, height: 800 })
  await expect(row(viewer, 'wallet')).toBeVisible()
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true)
  await expectNoSeriousViolations(viewer)
  await viewer.setViewportSize({ width: 1280, height: 800 })

  // Mia opens Checkout: the navigator stands beside the page with Checkout marked; opening the thread clears the mark
  await row(mia, 'checkout').locator('a').click()
  await expect(mia).toHaveURL(/\/specs\/TREE\/features\/checkout$/)
  await expect(mia.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  if (await isNewPage(mia)) {
    // the tree of the new screens has the requirements beside each document, and what is open on it (`specs-document-tree`, `specs-one-page`)
    const inTree = (name: RegExp) => mia.locator('.document-tree').getByRole('treeitem', { name })
    await mia.setViewportSize({ width: 1440, height: 900 }) // room for the tree, the text and the panel
    await expect(inTree(/^Checkout\b/)).toHaveAttribute('aria-current', 'page')
    await openPanel(mia, 'comments')
    await mia.locator(`[data-comment-thread-item="${thread.id}"] button`).first().click()
    await mia.goto(featuresPage(team, 'TREE'))
    await expect(row(mia, 'checkout')).toBeVisible()
    await expect(row(mia, 'checkout')).not.toHaveAttribute('data-unread', /.*/)
    await mia.goto(specsPaths.spec(team.orgSlug, 'TREE', payByLink.slug))
    await expect(inTree(/^Pay by link\b/)).toHaveAttribute('aria-current', 'page')
    await inTree(/^Search\b/).getByRole('link').click()
    await expect(mia).toHaveURL(/\/specs\/TREE\/features\/search$/)
    return
  }
  const rail = mia.locator('[data-with-feature-navigator="rail"] nav')
  await expect(rail.locator('[data-feature-row="checkout"]')).toHaveAttribute('aria-current', 'page')
  await expect(rail.locator('[data-feature-row="checkout"]')).toHaveAttribute('data-unread', '1')
  await expectNoSeriousViolations(mia, { include: '[data-with-feature-navigator] nav' })
  await openPanel(mia, 'comments')
  await mia.locator(`[data-comment-thread-item="${thread.id}"] button`).click()
  await expect(rail.locator('[data-feature-row="checkout"]')).not.toHaveAttribute('data-unread', /.*/)
  await mia.goto(featuresPage(team, 'TREE'))
  await expect(row(mia, 'checkout')).toBeVisible()
  await expect(row(mia, 'checkout')).not.toHaveAttribute('data-unread', /.*/)

  // a spec's page: its row is marked under Checkout; a narrower window has the navigator in a disclosure
  await mia.goto(specsPaths.spec(team.orgSlug, 'TREE', payByLink.slug))
  await expect(mia.locator('[data-with-feature-navigator="rail"] [data-spec-row="pay-by-link"]')).toHaveAttribute('aria-current', 'page')
  const disclosure = mia.locator('[data-feature-navigator-disclosure]')
  // the agent's drawer opened beside the page takes the rail's room, not the text's
  const textWidth = () => mia.locator('[data-spec-editor-content]').evaluate(element => element.clientWidth)
  await expect(mia.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await mia.keyboard.press('Alt+j')
  await expect(mia.locator('[data-agent-drawer]')).toBeVisible()
  await expect(disclosure).toBeVisible()
  expect(await textWidth()).toBeGreaterThan(400)
  await mia.keyboard.press('Alt+j')
  await expect(mia.locator('[data-agent-drawer]')).toBeHidden()
  await expect(mia.locator('[data-with-feature-navigator="rail"] [data-spec-row="pay-by-link"]')).toBeVisible()
  await mia.setViewportSize({ width: 800, height: 900 })
  await expect(disclosure).toBeVisible()
  await expect(disclosure.locator('[role="tree"]')).toHaveCount(0)
  await disclosure.locator('summary').click()
  await expect(disclosure.locator('[data-spec-row="pay-by-link"]')).toHaveAttribute('aria-current', 'page')
  await expectNoSeriousViolations(mia, { include: '[data-feature-navigator-disclosure]' })
  await disclosure.locator('[data-feature-row="search"] a').click()
  await expect(mia).toHaveURL(/\/specs\/TREE\/features\/search$/)
  await mia.setViewportSize({ width: 1280, height: 800 })
})

/** What the feature update's prompt holds: the feature document, or null for any other request. */
function featureAsked(body: unknown): string | null {
  const text = lastUserText(body)
  if (!text.includes('# Specs agent job: bring a feature up to date')) return null
  const at = /<untrusted_feature_document [^>]*>\n([\s\S]*?)\n<\/untrusted_feature_document>/.exec(text)
  return at ? at[1]! : null
}

/** A connection key the scripted model accepts; nothing secret about it. */
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const fenced = (markdown: string) => `Here is the document.\n\n\`\`\`\`markdown\n${markdown}\`\`\`\`\n`
const ADDED = 'A person can save a card at checkout and pay with it next time.'

async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

test.describe('feature updates with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('a finished spec: the agent suggests the edit, the Changes tab says so and the Suggestions tab lists it', async ({ browser, specsTeam, scriptedModel }) => {
    // a cold agent workspace starts its runner container first
    test.setTimeout(480_000)
    const asked: string[] = []
    const model = await scriptedModel((body) => {
      const feature = featureAsked(body)
      if (feature === null) return undefined
      asked.push(feature)
      return { content: fenced(`${feature}\n\n${ADDED}\n`) }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    await shareConnection(team, model)
    const project = await createProject(team, { name: 'Shop', key: 'SHOPA' })
    await addProjectMember(team, project.id, EDITOR, 'editor')
    const editor = team.people[EDITOR]!.page
    const client = clientOf(team, editor)
    const checkout = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: 'checkout', title: 'Checkout' } })
    const spec = await client.call('specs.specs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Saved cards', type: 'feature', flow: 'quick', features: [checkout.id] } })

    await openFeature(editor, team, 'SHOPA', 'checkout')
    await openPanel(editor, 'feature-changes')
    await expect(change(editor, 'saved-cards')).toHaveAttribute('data-change-state', 'open')
    await finishSpec(team, project.id, spec.id, editor)
    await expect(change(editor, 'saved-cards')).toHaveAttribute('data-update-state', 'updated', { timeout: 300_000 })
    await expect(change(editor, 'saved-cards').locator('[data-update-line]')).toHaveText(en('specs.features.changes.update.updated_one'))
    expect(asked).toHaveLength(1)
    await openPanel(editor, 'suggestions')
    await expect(editor.locator('[data-suggestion-source="agent"]')).toHaveCount(1)
    await expect(editor.locator('[data-suggestion-source="agent"]')).toContainText(ADDED)
  })
})
