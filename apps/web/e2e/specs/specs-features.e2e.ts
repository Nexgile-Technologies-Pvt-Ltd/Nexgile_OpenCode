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
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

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

const changesTab = (page: Page) => page.locator('[data-side-panel-tab="feature-changes"]')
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
  await editor.locator('[data-project-tab="features"]').click()
  await expect(editor).toHaveURL(/\/specs\/SHOP\/features$/)
  await expect(editor.locator('[data-project-tab="features"]')).toHaveAttribute('aria-current', 'page')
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
  await expect(editor.locator('[data-project-doc="checkout"]')).toContainText('.nexgile/features/checkout.md')
  await expect(editor.locator('[data-project-tab="features"]')).toHaveAttribute('aria-current', 'page')
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  const made = await features(team, project.id)
  expect(made.map((f) => ({ name: f.name, title: f.title }))).toEqual([{ name: 'checkout', title: 'Checkout' }])
  const checkout = made[0]!

  // its Changes tab: no spec changes it yet
  await changesTab(editor).click()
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
  await expect(editor.locator('[data-feature="payments"] [data-feature-link]')).toHaveText('Payments 💳 支払い')
  // an Editor renames; deleting is an Admin's
  await expect(editor.locator('[data-feature="checkout"] [data-feature-rename]')).toBeVisible()
  await expect(editor.locator('[data-feature-delete]')).toHaveCount(0)
  await expectNoSeriousViolations(editor)
  const payments = (await features(team, project.id)).find((f) => f.name === 'payments')!

  // New spec offers the project's features: "Saved cards", Quick Spec, changes Checkout
  await editor.locator('[data-project-tab="specs"]').click()
  await editor.getByRole('button', { name: en('specs.project.specs.newSpec') }).click()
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
  await changesTab(editor).click()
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
  await expectNoSeriousViolations(editor, { include: '[data-side-panel]' })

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
  await expect(viewer.locator('[data-feature="checkout"]')).toBeVisible()
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= 320)).toBe(true)
  await viewer.setViewportSize({ width: 1280, height: 800 })
  // the feature read-only, and its Changes tab
  await openFeature(viewer, team, 'SHOP', 'checkout')
  await changesTab(viewer).click()
  await expect(change(viewer, 'saved-cards').locator('[data-change-state-line]')).toHaveText(finishedOn)
  await expect(change(viewer, 'saved-cards').locator('[data-update-line]')).toHaveText(notUpdated)
  await expect(viewer.locator('[data-feature-changes] button')).toHaveCount(0)
  // the spec's header without Edit
  await viewer.goto(specsPaths.spec(team.orgSlug, 'SHOP', 'saved-cards'))
  await expect(viewer.locator('[data-spec-features-field] [data-spec-feature]')).toHaveCount(2)
  await expect(viewer.locator('[data-spec-features-edit]')).toHaveCount(0)
  // a feature's link in the header opens the feature
  await viewer.locator('[data-spec-feature="payments"]').click()
  await expect(viewer).toHaveURL(/\/specs\/SHOP\/features\/payments$/)
  await expect(viewer.locator('[data-project-doc="payments"]')).toBeVisible()

  // the Owner deletes Payments from the Features tab after the question; the Viewer, who has it open, is told it is
  // gone without a reload, and the spec's header no longer lists it
  const owner = team.owner.page
  await owner.goto(featuresPage(team, 'SHOP'))
  await owner.locator('[data-feature="payments"] [data-feature-delete]').click()
  const remove = owner.locator('[data-settings-dialog="delete-feature"]')
  await expect(remove).toContainText(en('specs.features.delete.question', { title: 'Payments 💳 支払い' }))
  await remove.locator('[data-delete-feature-confirm]').click()
  await expect(owner.locator('[data-feature="payments"]')).toHaveCount(0)
  await expect(viewer.locator('[data-project-doc]')).toHaveCount(0, { timeout: 20_000 })
  await viewer.goto(specsPaths.spec(team.orgSlug, 'SHOP', 'saved-cards'))
  await expect(viewer.locator('[data-spec-features-field] [data-spec-feature]')).toHaveCount(1)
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
    await changesTab(editor).click()
    await expect(change(editor, 'saved-cards')).toHaveAttribute('data-change-state', 'open')
    await finishSpec(team, project.id, spec.id, editor)
    await expect(change(editor, 'saved-cards')).toHaveAttribute('data-update-state', 'updated', { timeout: 300_000 })
    await expect(change(editor, 'saved-cards').locator('[data-update-line]')).toHaveText(en('specs.features.changes.update.updated_one'))
    expect(asked).toHaveLength(1)
    await editor.locator('[data-side-panel-tab="suggestions"]').click()
    await expect(editor.locator('[data-suggestion-source="agent"]')).toHaveCount(1)
    await expect(editor.locator('[data-suggestion-source="agent"]')).toContainText(ADDED)
  })
})
