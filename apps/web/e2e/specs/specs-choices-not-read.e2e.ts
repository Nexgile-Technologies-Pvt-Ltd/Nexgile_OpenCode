/**
 * #2231: a form offers something to choose from, and just that list cannot be read. It says so, with Retry, and never "there are none" or "it was deleted";
 * what was chosen before stays chosen, also when the form is saved meanwhile. A list that comes in parts is not over after its first part.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { openNewSpec } from './support/new-spec.ts'
import { clientOf, createProject, createSpec, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const KEY = 'PICK'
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
