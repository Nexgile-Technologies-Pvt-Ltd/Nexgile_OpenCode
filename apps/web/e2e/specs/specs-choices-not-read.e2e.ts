/**
 * #2231: a form offers something to choose from, and just that list cannot be read. It says so, with Retry, and never "there are none" or "it was deleted";
 * what was chosen before stays chosen, also when the form is saved meanwhile. A list that comes in parts is not over after its first part.
 */
import { randomUUID } from 'node:crypto'
import { DEFAULT_APPROVAL_POLICY } from '@nexgile/platform-client'
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { map, named, sheet, show } from './support/design-map.ts'
import { designShop } from './support/design-shop.ts'
import { inDocumentMenu, pressStep } from './support/document-actions.ts'
import { openNewSpec } from './support/new-spec.ts'
import { tool } from './support/own-bar.ts'
import { openPanel, showTab } from './support/side-panel.ts'
import { openDocument } from './support/spec-editor.ts'
import { newAddress } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const KEY = 'PICK'
const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const MEMBERS = /\/spec-projects\/[^/]+\/members(\?|$)/
const SPECS = /\/spec-projects\/[^/]+\/specs(\?|$)/
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const dialog = (page: Page) => page.locator('dialog[open]')
const isUnread = (key: string) => `[data-specs-problem="specs.project.notRead.${key}"]`

/** Refuses a reading until the function that it answers is called. */
async function refuse(team: SpecsTeam, page: Page, reading: RegExp): Promise<() => Promise<void>> {
  team.owner.consoleGuard.allow(/status of 500/)
  await page.route(reading, (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }) : route.fallback()))
  return () => page.unroute(reading)
}
const retry = (page: Page, key: string) => dialog(page).locator(isUnread(key)).getByRole('button', { name: en('specs.project.retry'), exact: true }).click()

test('a planned release keeps its features and its code while they cannot be read, also when it is saved', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const at = { orgId: team.orgId, projectId: project.id }
  const features = []
  for (const name of ['basket', 'checkout']) features.push(await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name, title: name } }))
  const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
  const connected = await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repository!.id } })
  const { release } = await client.call('specs.releases.create', {
    params: at,
    body: { name: 'Autumn', kind: 'release', date: day(30), scope: { type: 'features', featureIds: [features[0]!.id] }, repositories: [{ repositoryId: connected.id, refType: 'branch', ref: 'main' }] },
  }, { idempotencyKey: randomUUID() })
  const now = async () => (await client.call('specs.releases.get', { params: { orgId: team.orgId, releaseId: release.id } })).release
  const change = page.locator(`[data-release-row="${release.id}"] [data-release-change]`)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/releases`, change)

  const form = dialog(page)
  let again = await refuse(team, page, /\/documents\?.*kind=feature/)
  await change.click()
  await expect(form.locator(isUnread('features'))).toBeVisible()
  await expect(form.locator('[data-release-dropped]')).toHaveCount(0)
  await expect(form).not.toContainText(en('specs.releases.form.noFeatures'))
  await expect(form.locator('[data-release-choices="missing"]')).toContainText('1 chosen')
  // saved as it is, it loses nothing
  await form.locator('[data-release-name-input]').fill('Autumn 2027')
  await form.locator('[data-release-save]').click()
  await expect(form).toHaveCount(0)
  expect(await now()).toMatchObject({ name: 'Autumn 2027', scope: { type: 'features', featureIds: [features[0]!.id] } })

  await change.click()
  await expect(form.locator(isUnread('features'))).toBeVisible()
  await again()
  await retry(page, 'features')
  await expect(form.locator(`[data-release-choice="${features[0]!.id}"]`)).toBeChecked()
  await expect(form.locator(`[data-release-choice="${features[1]!.id}"]`)).not.toBeChecked()
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)

  again = await refuse(team, page, /\/spec-projects\/[^/]+\/repositories(\?|$)/)
  await change.click()
  await expect(form.locator(isUnread('repositories'))).toBeVisible()
  await form.locator('[data-release-name-input]').fill('Harvest')
  await form.locator('[data-release-save]').click()
  await expect(form).toHaveCount(0)
  expect((await now()).repositories).toMatchObject([{ repositoryId: connected.id, refType: 'branch', ref: 'main' }])
  await change.click()
  await expect(form.locator(isUnread('repositories'))).toBeVisible()
  await again()
  await retry(page, 'repositories')
  await expect(form.locator(`[data-release-repository="${connected.id}"] input[type="checkbox"]`)).toBeChecked()
})

test('a planned release keeps a spec that stands on the second page of the list', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const at = { orgId: team.orgId, projectId: project.id }
  const [late] = [await createSpec(team, project.id, { name: 'Gift cards', type: 'feature' }), await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })]
  const { release } = await client.call('specs.releases.create', { params: at, body: { name: 'Autumn', kind: 'release', date: day(30), scope: { type: 'specs', specIds: [late.id] } } }, { idempotencyKey: randomUUID() })
  // as with more than a hundred of them: the second page is asked for, and comes later
  let bring = () => {}
  const isAsked = new Promise<void>((resolve) => { bring = resolve })
  await page.route(/\/spec-projects\/[^/]+\/specs(\?|$)/, async (route) => {
    const url = new URL(route.request().url())
    if (route.request().method() !== 'GET') return route.fallback()
    const isSecond = url.searchParams.get('cursor') === 'second'
    if (isSecond) await isAsked
    url.searchParams.delete('cursor')
    const response = await route.fetch({ url: url.href })
    const list = await response.json()
    await route.fulfill({ response, json: { ...list, items: list.items.filter((one: { id: string }) => (one.id === late.id) === isSecond), nextCursor: isSecond ? null : 'second' } })
  })
  const change = page.locator(`[data-release-row="${release.id}"] [data-release-change]`)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/releases`, change)
  await change.click()
  const form = dialog(page)
  await expect(form.locator('[data-release-scope-input="specs"]')).toBeChecked()
  await expect(form).toContainText(en('specs.releases.form.loadingChoices'))
  bring()
  await expect(form.locator(`[data-release-choice="${late.id}"]`)).toBeChecked()
  await expect(form.locator('[data-release-dropped]')).toHaveCount(0)
  await form.locator('[data-release-save]').click()
  await expect(form).toHaveCount(0)
  expect((await client.call('specs.releases.get', { params: { orgId: team.orgId, releaseId: release.id } })).release.scope).toEqual({ type: 'specs', specIds: [late.id] })
})

test('a new spec, the file of an API contract and the filter of the runs: what could not be read is named, and Retry brings it', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const at = { orgId: team.orgId, projectId: project.id }
  const base = specsPaths.project(team.orgSlug, KEY)
  await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'basket', title: 'Basket' } })
  const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
  const connected = await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repository!.id } })
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  const contract = await client.call('specs.contracts.create', { params: { orgId: team.orgId, specId: spec.id }, body: { name: 'orders.openapi.yaml', text: 'openapi: 3.1.0\ninfo:\n  title: Orders\n  version: 1.0.0\npaths: {}\n' } }, { idempotencyKey: randomUUID() })
  const { automation } = await client.call('specs.automations.create', {
    params: at,
    body: { name: 'Every Monday', enabled: false, trigger: { type: 'schedule', cron: '0 9 * * 1', timezone: 'Europe/London' }, action: { type: 'agent_prompt', instructions: 'Write down what changed.', tools: {} } },
  })

  const ends = [await refuse(team, page, /\/documents\?.*kind=feature/), await refuse(team, page, /\/spec-projects\/[^/]+\/repositories(\?|$)/), await refuse(team, page, /\/spec-projects\/[^/]+\/automations(\?|$)/)]
  const form = await openNewSpec(page, team, KEY)
  await expect(form.locator(isUnread('features'))).toBeVisible()
  await expect(form.locator(isUnread('repositories'))).toBeVisible()
  await ends[0]!()
  await retry(page, 'features')
  await expect(form.locator(isUnread('features'))).toHaveCount(0)
  await expect(form.getByRole('checkbox', { name: 'Basket' })).toBeVisible()
  await page.keyboard.press('Escape')

  await openShown(page, team, `${base}/s/${spec.slug}/contract/${contract.id}`, page.locator('[data-editor-ready="true"]'))
  await (await inDocumentMenu(page, '[data-contract-action="repository"]')).click()
  await expect(dialog(page).locator(isUnread('repositories'))).toBeVisible()
  await expect(dialog(page)).not.toContainText(en('specs.contracts.path.noRepository'))
  await ends[1]!()
  await retry(page, 'repositories')
  await expect(dialog(page).locator('select')).toHaveValue(connected.id)
  await page.keyboard.press('Escape')

  const filter = page.locator('[data-runs-automation]')
  await openShown(page, team, `${base}/automations/runs?automation=${automation.id}`, filter)
  await expect(page.locator(isUnread('automations'))).toBeVisible()
  await expect(filter).toHaveValue(automation.id)
  await expect(filter).not.toContainText(en('specs.automations.runsPage.gone'))
  await ends[2]!()
  await page.locator(isUnread('automations')).getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
  await expect(filter.locator('option:checked')).toHaveText('Every Monday')
})

test('a new item, a new design document, a theme and the parts of the design: what could not be read is named, and Retry brings it', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }])
  const { page } = team.owner
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const at = { orgId: team.orgId, projectId: project.id }
  const base = specsPaths.project(team.orgSlug, KEY)
  await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'basket', title: 'Basket' } })
  await client.call('specs.projectDocs.create', { params: at, body: { kind: 'system_design', name: 'checkout-service', title: 'Checkout service', scope: 'service' } })
  await client.call('specs.designCategories.create', { params: at, body: { name: 'Screens', startingText: '' } })
  const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
  const connected = await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repository!.id } })
  const { theme } = await client.call('specs.themes.create', { params: at, body: { title: 'Returns are hard' } }, { idempotencyKey: randomUUID() })
  const screen = page.locator('#main')

  let features = await refuse(team, page, /\/features\/tree(\?|$)/)
  await openShown(page, team, `${base}/items`, page.locator('[data-new-item-open]').first())
  await page.locator('[data-new-item-open]').first().click()
  await expect(dialog(page).locator(isUnread('features'))).toBeVisible()
  await features()
  await retry(page, 'features')
  await expect(dialog(page).locator('[data-new-item-feature] option', { hasText: 'Basket' })).toBeAttached()
  await expect(dialog(page).locator(isUnread('features'))).toHaveCount(0)
  await page.keyboard.press('Escape')

  features = await refuse(team, page, /\/features\/tree(\?|$)/)
  await openShown(page, team, `${base}/feedback/themes/THM-${theme.number}`, page.locator('[data-desk-more-toggle]'))
  await page.locator('[data-desk-more-toggle]').click()
  await expect(screen.locator(isUnread('features'))).toBeVisible()
  await features()
  await screen.locator(isUnread('features')).getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
  await expect(page.locator('[data-theme-set="feature"] option', { hasText: 'Basket' })).toBeAttached()
  await expect(screen.locator(isUnread('features'))).toHaveCount(0)

  // who can look after it: an Admin of the organisation who is not in the project is known only from the organisation's list
  const people = await refuse(team, page, /\/orgs\/[^/]+\/members(\?|$)/)
  await openShown(page, team, `${base}/feedback/themes/THM-${theme.number}`, page.locator('[data-desk-more-toggle]'))
  await page.locator('[data-desk-more-toggle]').click()
  const ada = page.locator(`[data-theme-set="assignee"] option[value="${team.people[ADMIN]!.userId}"]`)
  await expect(screen.locator(isUnread('people'))).toBeVisible()
  await expect(ada).toHaveCount(0)
  await people()
  await screen.locator(isUnread('people')).getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
  await expect(ada).toBeAttached()
  await expect(screen.locator(isUnread('people'))).toHaveCount(0)

  const ends = [await refuse(team, page, /\/feature-designs(\?|$)/), await refuse(team, page, /\/design-categories(\?|$)/), await refuse(team, page, /\/spec-projects\/[^/]+\/repositories(\?|$)/), await refuse(team, page, /\/design-components(\?|$)/)]
  const parts = page.locator('[data-design-components]')
  await openShown(page, team, `${base}/design?view=text`, parts)
  await expect(parts).not.toContainText(en('specs.designDocs.component.loading'))
  await ends[3]!()
  await parts.getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
  await expect(parts).toContainText(en('specs.designDocs.page.noComponents'))
  await page.locator('[data-new-design-doc]').filter({ visible: true }).first().click()
  for (const key of ['features', 'designCategories', 'repositories']) await expect(dialog(page).locator(isUnread(key))).toBeVisible()
  for (const [n, key] of ['features', 'designCategories', 'repositories'].entries()) {
    await ends[n]!()
    await retry(page, key)
    await expect(dialog(page).locator(isUnread(key))).toHaveCount(0)
  }
  await expect(dialog(page).getByRole('radio', { name: 'Screens' })).toBeVisible()
  await expect(dialog(page).locator('[data-new-design-doc-field="repository"]')).toHaveValue(connected.id)
})

const anywhere = (page: Page, key: string) => page.locator(isUnread(key)).filter({ visible: true })
/** The page says that the list could not be read; `end` lets it through, and Retry brings it. */
async function bring(page: Page, key: string, end: () => Promise<void>): Promise<void> {
  await expect(anywhere(page, key).first()).toBeVisible()
  await end()
  await anywhere(page, key).first().getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
  await expect(anywhere(page, key)).toHaveCount(0)
}

test('a term, a change request, an oddity and folders: what could not be read is named, and Retry brings it', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const at = { orgId: team.orgId, projectId: project.id }
  const base = specsPaths.project(team.orgSlug, KEY)
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  for (const repository of (await fakeGithub.installApp(team.org, { repositories: ['specs-demo', 'hello-world'] })).repositories) await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repository.id } })
  const { release } = await client.call('specs.releases.create', { params: at, body: { name: 'Autumn', kind: 'release', scope: { type: 'specs', specIds: [spec.id] } } }, { idempotencyKey: randomUUID() })
  await client.call('specs.releases.freeze', { params: { orgId: team.orgId, releaseId: release.id }, body: { version: release.version } })

  await test.step('a term: who is asked', async () => {
    await openShown(page, team, `${base}/settings/terms`, page.locator('[data-term-add]'))
    const end = await refuse(team, page, /\/spec-projects\/[^/]+\/members(\?|$)/)
    await page.reload()
    await page.locator('[data-term-add]').click()
    await bring(page, 'people', end)
    await expect(page.locator('[data-term-field="ownerUserId"] option')).toHaveCount(2)
  })
  await test.step('a change request: the release it changes', async () => {
    const end = await refuse(team, page, /\/releases\?.*state=frozen/)
    await openShown(page, team, `${base}/changes/new`, page.locator('[data-change-fields]'))
    await bring(page, 'releases', end)
    await expect(page.locator('[data-change-field="release"] option', { hasText: 'Autumn' })).toBeAttached()
  })
  await test.step('an oddity: in which repository its file is', async () => {
    const end = await refuse(team, page, /\/spec-projects\/[^/]+\/repositories(\?|$)/)
    await openShown(page, team, `${base}/oddities`, page.locator('[data-point-add]'))
    await page.locator('[data-point-add]').click()
    await bring(page, 'repositories', end)
    await expect(dialog(page).locator('[data-place-field="repository"] option')).toHaveCount(2)
    await page.keyboard.press('Escape')
  })
  await test.step('an open point: the documents that it can be linked to', async () => {
    await client.call('specs.projectDocs.create', { params: at, body: { kind: 'product', name: 'who-buys-here', title: 'Who buys here' } })
    const { point } = await client.call('specs.openPoints.create', { params: at, body: { kind: 'assumption', title: 'Everybody has a phone' } }, { idempotencyKey: randomUUID() })
    await openShown(page, team, `${base}/open-points/OP-${point.number}`, page.locator('[data-point-action="link"]'))
    const end = await refuse(team, page, /\/spec-projects\/[^/]+\/documents(\?|$)/)
    await page.locator('[data-point-action="link"]').click()
    await bring(page, 'documents', end)
    await expect(dialog(page).locator('option', { hasText: 'Who buys here' })).toBeAttached()
    await page.keyboard.press('Escape')
  })
  await test.step('folders: one for each feature, one for each repository', async () => {
    await openShown(page, team, `${base}/requirements`, page.locator('#main h1').first())
    const ends = [await refuse(team, page, /\/features\/tree(\?|$)/), await refuse(team, page, /\/spec-projects\/[^/]+\/repositories(\?|$)/)]
    await (await tool(page, '[data-set-up-folders]')).first().click()
    const none = ['features', 'repositories'].map((of) => en(`specs.contents.setUp.${of}.none`))
    await expect(anywhere(page, 'repositories')).toBeVisible()
    for (const words of none) await expect(dialog(page)).not.toContainText(words)
    await bring(page, 'features', ends[0]!)
    await bring(page, 'repositories', ends[1]!)
    // now it is known: no spec names a feature, and no design a place in the code
    for (const words of none) await expect(dialog(page)).toContainText(words)
    await page.keyboard.press('Escape')
  })
})

test('an approval policy, a message, a list of demands, a source and an automation: what could not be read is named, and Retry brings it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const at = { orgId: team.orgId, projectId: project.id }
  const base = specsPaths.project(team.orgSlug, KEY)
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  await client.call('specs.approvalTemplates.create', { params: { orgId: team.orgId }, body: { name: 'Two people', policy: { ...DEFAULT_APPROVAL_POLICY, required: 2 } } })

  await test.step('an approval policy: the templates of the organisation', async () => {
    await openShown(page, team, `${specsPaths.spec(team.orgSlug, KEY, spec.slug)}/requirements`, page.locator('[data-editor-ready="true"]'))
    const end = await refuse(team, page, /\/approval-templates(\?|$)/)
    await (await inDocumentMenu(page, '[data-approval-policy-open]')).click()
    await bring(page, 'approvalTemplates', end)
    await expect(dialog(page).locator('option', { hasText: 'Two people' })).toBeAttached()
    await page.keyboard.press('Escape')
  })
  await test.step('a message: the theme it belongs to', async () => {
    await client.call('specs.themes.create', { params: at, body: { title: 'Returns are hard' } }, { idempotencyKey: randomUUID() })
    const { item } = await client.call('specs.feedback.submit', { params: at, body: { title: 'I cannot send it back', body: 'The button does nothing.' } }, { idempotencyKey: randomUUID() })
    const end = await refuse(team, page, /\/themes(\?|$)/)
    await openShown(page, team, `${base}/feedback/${item.key}`, page.locator('[data-feedback-section="triage"]'))
    await bring(page, 'themes', end)
    await expect(page.locator('[data-feedback-section="triage"] option', { hasText: 'Returns are hard' })).toBeAttached()
  })
  await test.step('a list of demands: who can answer them', async () => {
    const list = await client.call('specs.demandLists.create', { params: at, body: { name: 'Policy', kind: 'regulation', fileIds: [] } }, { idempotencyKey: randomUUID() })
    const end = await refuse(team, page, /\/spec-projects\/[^/]+\/members(\?|$)/)
    await openShown(page, team, `${base}/demands?list=${list.id}`, page.locator('#main h1').first())
    await bring(page, 'people', end)
  })
  await test.step('a source: the files of the project, of which nobody says that there are none', async () => {
    await openShown(page, team, `${specsPaths.spec(team.orgSlug, KEY, spec.slug)}/requirements`, page.locator('[data-editor-ready="true"]'))
    const end = await refuse(team, page, /\/spec-projects\/[^/]+\/knowledge(\?|$)/)
    await openPanel(page, 'sources')
    await page.locator('[data-source-add]').click()
    const files = dialog(page).locator('[data-choices="file"]')
    await expect(files.locator('[data-choices-status="failed"]')).toBeAttached()
    await expect(files).not.toContainText(en('specs.sources.add.noFiles'))
    await end()
    await files.getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
    await expect(files).toContainText(en('specs.sources.add.noFiles'))
    await page.keyboard.press('Escape')
  })
  await test.step('a new spec from what is there: the systems that are connected', async () => {
    const end = await refuse(team, page, /\/knowledge-connections(\?|$)/)
    await openShown(page, team, `/o/${team.orgSlug}/specs/start`, page.locator('[data-already="documents"]'))
    await page.locator('[data-already="documents"]').click()
    await bring(page, 'connections', end)
  })
  await test.step('an automation: whatever it can name', async () => {
    const end = await refuse(team, page, /\/spec-projects\/[^/]+\/phases(\?|$)/)
    await openShown(page, team, `${base}/automations/new`, page.locator('[data-automation-form]'))
    await bring(page, 'choices', end)
  })
})

test('an address for alarms, the release that a page is about, and the search for a feature: none is offered or denied before it was read', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const at = { orgId: team.orgId, projectId: project.id }
  const base = specsPaths.project(team.orgSlug, KEY)
  await test.step('alarms: whoever has an address already is not offered to make the first one', async () => {
    const { address } = await client.call('specs.feedbackAlarms.make', { params: at, body: { madeAt: null } })
    const end = await refuse(team, page, /\/feedback-alarms(\?|$)/)
    await openShown(page, team, `${base}/feedback/connect`, page.locator('[data-connect-open="alarms"]'))
    await page.locator('[data-connect-open="alarms"]').click()
    const panel = page.locator('[data-connect-panel="alarms"]')
    await expect(panel.locator(isUnread('alarmAddress'))).toBeVisible()
    await expect(panel.locator('[data-connect-alarms-make]')).toHaveCount(0)
    await bring(page, 'alarmAddress', end)
    await expect(panel).toContainText(address!.ends)
    await expect(panel.locator('[data-connect-alarms-switch]')).toBeVisible()
  })
  await test.step('a page of the design and the code it describes: the releases', async () => {
    const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
    const connected = await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repository!.id } })
    await client.call('specs.releases.create', { params: at, body: { name: 'Release 5', kind: 'release', freeze: true, repositories: [{ repositoryId: connected.id, refType: 'branch', ref: 'main' }] } }, { idempotencyKey: randomUUID() })
    await client.call('specs.projectDocs.create', { params: at, body: { kind: 'system_design', name: 'sessions', title: 'Sessions', scope: 'service' } })
    const releases = /\/spec-projects\/[^/]+\/releases(\?|$)/
    await openShown(page, team, `${base}/design/sessions`, page.locator('[data-editor-ready="true"]'))
    let end = await refuse(team, page, releases)
    await openPanel(page, 'design-docs.links')
    await bring(page, 'releases', end)
    await expect(page.getByRole('combobox', { name: en('specs.designDocs.release.label') }).getByRole('option', { name: 'Release 5' })).toBeAttached()
    end = await refuse(team, page, releases)
    await openShown(page, team, `${base}/design?view=text`, page.locator('[data-code-coverage]'))
    await bring(page, 'releases', end)
    await expect(page.locator('[data-coverage-release] option', { hasText: 'Release 5' })).toBeAttached()
  })
  await test.step('the old system beside the new one: a search of which one half failed says so', async () => {
    const old = await createProject(team, { name: 'Old shop', key: 'OLDS' })
    await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: old.id }, body: { kind: 'feature', name: 'shipping', title: 'Shipping costs' } })
    const plan = await client.call('specs.parity.create', { params: at, body: { name: 'Old to new', old: { projectId: old.id } } })
    await openShown(page, team, `${base}/parity?plan=${plan.id}&view=runs`, page.locator('[data-runs-import]').first())
    await page.locator('[data-runs-import]').first().click()
    await page.locator('[data-runs-day]').fill('2026-12-01')
    await page.locator('[data-runs-cases]').fill('10')
    await page.locator('[data-runs-file]').setInputFiles({ name: 'night.csv', mimeType: 'text/csv', buffer: Buffer.from('case,field,old,new,group\n1,Shipping,4.90,0.00,AT') })
    await page.locator('[data-runs-save]').click()
    await page.locator('[data-runs-add-rule]').click()
    const [form, search] = [dialog(page), dialog(page).locator('[data-runs-item-search]')]
    const end = await refuse(team, page, /\/items\?.*level=rule/)
    await search.fill('shipping')
    await expect(form.locator('[data-runs-items="1"]')).toContainText('Shipping costs')
    await expect(form).toContainText(en('specs.project.notRead.searchPart'))
    await search.fill('xylophone')
    await expect(form).toContainText(en('specs.project.notRead.search'))
    await expect(form).not.toContainText(en('specs.parityRuns.rule.itemNone'))
    await end()
    await search.fill('xylophones')
    await expect(form).toContainText(en('specs.parityRuns.rule.itemNone'))
    await search.fill('shipping costs')
    await expect(form.locator('[data-runs-items="1"]')).toBeVisible()
    await expect(form).not.toContainText(en('specs.project.notRead.searchPart'))
  })
})

test('the code of a part on the design map: a place is not taken for found while nobody knows', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const shop = await designShop(team, fakeGithub, KEY)
  const gone = en('specs.designMap.box.notThere')
  const end = await refuse(team, page, /\/documents\/[^/]+\/links(\?|$)/)
  await openShown(page, team, shop.url(`?part=${shop.ids['checkout-service']}`), map(page))
  await named(page, 'Clearing job').click()
  await show(page, 'code').click()
  const place = sheet(page).locator('[data-box-place="services/checkout/src/clearing.ts"]')
  await expect(place).toBeVisible()
  await expect(place).not.toContainText(gone)
  await bring(page, 'codePlaces', end)
  await expect(place).toContainText(gone)
})

test('the window in which one approves says which of its warnings could not be read', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  const warnings: Record<string, RegExp> = {
    begunWork: /\/spec-projects\/[^/]+\/work-items\?/,
    openCases: /\/spec-documents\/[^/]+\/cases(\?|$)/,
    impact: /\/specs\/[^/]+\/impact(\?|$)/,
    topics: /\/spec-projects\/[^/]+\/topics(\?|$)/,
    overlaps: /\/specs\/[^/]+\/overlaps(\?|$)/,
    quality: /\/documents\/[^/?]+(\?|$)/,
  }
  await openShown(page, team, `${specsPaths.spec(team.orgSlug, KEY, spec.slug)}/requirements`, page.locator('[data-editor-ready="true"]'))
  const ends = new Map<string, () => Promise<void>>()
  for (const [key, reading] of Object.entries(warnings)) ends.set(key, await refuse(team, page, reading))
  await pressStep(page, 'requirements', 'approve')
  const approve = page.locator('[data-settings-dialog="approve-phase"]')
  for (const key of ends.keys()) await expect(approve.locator(isUnread(key)), key).toBeVisible()
  for (const [key, end] of ends) {
    await end()
    await retry(page, key)
    await expect(approve.locator(isUnread(key)), key).toHaveCount(0)
  }
})

test('the people and the specs of a project: a window that offers them says that they could not be read, also when the page under it had asked for them', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { page } = team.owner
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const at = { orgId: team.orgId, projectId: project.id }
  const base = specsPaths.project(team.orgSlug, KEY)
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  const eddie = (select: string) => page.locator(`${select} option`, { hasText: 'Eddie' })

  await test.step('an open point: its owner and its spec, which the page asked for', async () => {
    await openShown(page, team, `${base}/open-points`, page.locator('[data-point-add]'))
    const ends = [await refuse(team, page, MEMBERS), await refuse(team, page, SPECS)]
    await page.reload()
    await page.locator('[data-point-add]').click()
    await bring(page, 'people', ends[0]!)
    await expect(eddie('dialog [data-point-owner-select]')).toBeAttached()
    await bring(page, 'specs', ends[1]!)
    await expect(dialog(page).locator('[data-point-spec-select] option', { hasText: 'Checkout' })).toBeAttached()
    // the page offers them as well now
    await expect(eddie('[data-point-filter-owner]')).toBeAttached()
    await page.keyboard.press('Escape')
  })
  await test.step('an open point about a topic, whose window asks for them', async () => {
    const add = page.locator('[data-topic-action="point"]').first()
    await openShown(page, team, `${base}/topics`, add)
    await page.reload()
    const end = await refuse(team, page, MEMBERS)
    await add.click()
    await bring(page, 'people', end)
    await expect(eddie('dialog [data-point-owner-select]')).toBeAttached()
    await page.keyboard.press('Escape')
  })
  await test.step('the history: whose work is shown', async () => {
    const end = await refuse(team, page, MEMBERS)
    const filters = page.locator('[data-filters-open]')
    await openShown(page, team, `${base}/history`, filters)
    await page.reload()
    await filters.click()
    await expect(anywhere(page, 'people')).toBeVisible()
    await expect(eddie('[data-history-filter="by"]')).toHaveCount(0)
    await bring(page, 'people', end)
    await expect(eddie('[data-history-filter="by"]')).toBeAttached()
  })
  await test.step('the link of a message to a spec: never "there are none"', async () => {
    const { item } = await client.call('specs.feedback.submit', { params: at, body: { title: 'The voucher is refused', body: 'It happened on my telephone.' } })
    const end = await refuse(team, page, SPECS)
    await openShown(page, team, `${base}/feedback/${item.key}`, page.locator('[data-feedback-link-add]'))
    await page.reload()
    const form = page.locator('[data-feedback-link-add]')
    await form.getByLabel(en('specs.feedback.links.kind')).selectOption('spec')
    await expect(anywhere(page, 'specs')).toBeVisible()
    await expect(form).not.toContainText(en('specs.feedback.links.noSpecs'))
    await bring(page, 'specs', end)
    await expect(form.locator('option', { hasText: 'Checkout' })).toBeAttached()
  })
  await test.step('a parity plan: the projects, which are no longer on their way', async () => {
    const start = page.locator('[data-parity-start]').first()
    await openShown(page, team, `${base}/parity`, start)
    const end = await refuse(team, page, /\/spec-projects(\?|$)/)
    await start.click()
    const form = dialog(page)
    await expect(form.getByRole('button', { name: en('specs.project.retry'), exact: true })).toBeVisible()
    await expect(form).not.toContainText(en('specs.parity.form.reading'))
    await end()
    await form.getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
    await expect(form.locator('option', { hasText: en('specs.parity.form.thisProject', { name: 'Shop' }) })).toBeAttached()
    await page.keyboard.press('Escape')
  })
  await test.step('a feature that is deleted: who loses access', async () => {
    await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'payments', title: 'Payments' } })
    const row = page.locator('[data-feature-row="payments"]')
    await openShown(page, team, `${base}/features`, row)
    const end = await refuse(team, page, /\/area-readers\?/)
    await row.getByRole('button', { name: en('specs.features.depth.detailsOf', { title: 'Payments' }) }).click()
    await page.locator('[data-feature-about] [data-feature-delete]').click()
    await bring(page, 'readers', end)
    await page.keyboard.press('Escape')
  })
})

test('a comment, a repository that goes and a feature that is taken off a spec: what the person is warned of is not passed over when it could not be read', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { page } = team.owner
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const at = { orgId: team.orgId, projectId: project.id }
  const base = specsPaths.project(team.orgSlug, KEY)
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const feature = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'payments', title: 'Payments' } })
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  await client.call('specs.features.setForSpec', { params: { orgId: team.orgId, specId: spec.id }, body: { documentIds: [feature.id] } })
  const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
  await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repository!.id } })

  await test.step('a comment: whom it can mention, and that guests read it', async () => {
    const requirements = spec.documents.find((d) => d.kind === 'requirements')!.id
    await client.call('specs.guests.invite', { params: at, body: { email: newAddress('guest'), documentIds: [requirements], role: 'commenter' } })
    const end = await refuse(team, page, MEMBERS)
    await openDocument(page, team, { project, spec }, 'requirements')
    await page.keyboard.press('Control+Alt+KeyM')
    const form = page.locator('[data-new-comment]')
    await expect(form.locator(isUnread('audience'))).toBeVisible()
    await expect(form.locator('[data-new-comment-audience]')).toHaveCount(0)
    await bring(page, 'audience', end)
    await expect(form.locator('[data-new-comment-audience="all"]')).toBeVisible()
    await form.locator('[data-comment-input]').fill('')
    await form.locator('[data-comment-input]').pressSequentially('@Edd')
    await expect(page.getByRole('option', { name: /Eddie/ })).toBeVisible()
  })
  await test.step('a feature that is taken off: the links that go with it', async () => {
    const end = await refuse(team, page, /\/rule-changes(\?|$)/)
    await openDocument(page, team, { project, spec }, 'requirements')
    await showTab(page, 'connections')
    await page.locator('[data-spec-features-edit]').click()
    const box = dialog(page).locator('[data-feature-choice="payments"]')
    await expect(box).toBeChecked()
    await expect(dialog(page).locator(isUnread('ruleLinks'))).toHaveCount(0)
    await box.uncheck()
    await bring(page, 'ruleLinks', end)
    await page.keyboard.press('Escape')
  })
  await test.step('a repository that is disconnected: what goes with it', async () => {
    const end = await refuse(team, page, /\/forks(\?|$)/)
    const disconnect = page.getByRole('button', { name: `Disconnect ${repository!.fullName}` })
    await openShown(page, team, `${base}/settings/repositories`, disconnect)
    await disconnect.click()
    await bring(page, 'forks', end)
    await page.keyboard.press('Escape')
  })
})

test('the people of a project that no server answered for are there once one does, without a press', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { page } = team.owner
  const project = await createProject(team, { name: 'Shop', key: KEY })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const base = specsPaths.project(team.orgSlug, KEY)
  team.owner.consoleGuard.allow('net::ERR_FAILED')
  let refused = 0
  await page.route(MEMBERS, (route) => {
    refused += 1
    return route.abort('failed')
  })
  const owners = page.locator('[data-point-filter-owner]')
  await openShown(page, team, `${base}/open-points`, page.locator('[data-point-add]'))
  await expect.poll(() => refused).toBeGreaterThan(0)
  await expect(owners.locator('option', { hasText: 'Eddie' })).toHaveCount(0)
  await page.unroute(MEMBERS)
  await expect(owners.locator('option', { hasText: 'Eddie' })).toBeAttached({ timeout: 30_000 })
})
