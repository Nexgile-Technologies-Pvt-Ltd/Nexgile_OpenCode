/**
 * SWI-1: each automation offered at the moment when it would have helped (docs/specs/automations.md, "Offered at the right moment"), on the
 * local stack with the fake GitHub and a scripted model. With the switch `specs.full_depth`.
 *
 * - The moments (no runner needed): somebody new sees nothing in the first ten minutes; messages that nobody sorts, a requirement that was
 *   changed after its design, code that was merged; one new offer a day for each person, over all their projects; a Viewer sees none; why now
 *   and what a month costs on each card; Not now, two weeks later again, Never here; an answer of three seconds that is pressed for twice; two people at the same time;
 *   keyboard, axe in light and dark, every width; what the lines of the page Automations would have done; with the switch off the page as before.
 * - The presses (runner containers): **Try it once first** runs once and leaves nothing on; **Switch it on** starts with the messages that
 *   are there, and the next one is sorted by itself.
 */
import type { Page } from '@playwright/test'
import type { AutomationOfferId } from '@nexgile/platform-client'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers, ScriptedModel } from '../support/fixtures.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { alone } from '../support/alone.ts'
import { budgetCounts, percentile, pressToShown } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { seedDocument, seedDocuments, writeFromOutside } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const NAME: Record<AutomationOfferId, string> = { sort: en('specs.automations.lines.sort.name'), design: en('specs.automations.lines.design.name'), compare: en('specs.automations.lines.compare.name') }

const home = (page: Page) => page.getByRole('heading', { level: 1, name: 'Home' })
const offers = (page: Page) => page.locator('[data-offers]')
const card = (page: Page, offer: AutomationOfferId) => page.locator(`[data-offer="${offer}"]`)
const press = (page: Page, offer: AutomationOfferId, what: 'yes' | 'try' | 'not_now' | 'never') => card(page, offer).locator(`[data-offer-press="${what}"]`)
const outcome = (page: Page, offer: AutomationOfferId) => page.locator(`[data-offer-outcome="${offer}"]`)
const said = (page: Page) => page.locator('[data-offer-said]')
const line = (page: Page, id: string) => page.locator(`[data-automation-line="${id}"]`)

/** `prices`: somebody entered what the model costs, so the page can say it. */
async function connectModel(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>, prices?: { inputPrice: number; cachedInputPrice: number; outputPrice: number }): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, ...(prices ? { modelDetails: { [model.model]: prices } } : {}), apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', { params: { orgId: team.orgId }, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
}
const demoOf = async (team: SpecsTeam, fakeGithub: FakeGithubHelpers) => (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories.find((r) => r.fullName.endsWith('/specs-demo'))!

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the rows are this test's own. */
const systemSql = (...statements: string[]) =>
  platformScript(['-e', ['const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })', `for (const q of ${JSON.stringify(statements)}) await sql.unsafe(q)`, 'await sql.close()'].join('\n')])
/** A quarter of an hour goes by, or a day, for everybody of the organisation. */
const later = (team: SpecsTeam, time: '15 minutes' | '25 hours') =>
  systemSql(`update automation_offer_views set since = since - interval '${time}', offered_at = offered_at - interval '${time}' where org_id = '${team.orgId}'`)
/** The two weeks after a **Not now** are over. */
const twoWeeksLater = (team: SpecsTeam) =>
  systemSql(`update automation_offers set quiet_until = quiet_until - interval '15 days', answered_at = answered_at - interval '15 days' where org_id = '${team.orgId}' and answer = 'not_now'`)

/** Opens the home and waits until the server knows that the person was there: their first ten minutes begin with it. */
async function visit(page: Page, team: SpecsTeam, url: string): Promise<void> {
  const known = page.waitForResponse((r) => r.url().endsWith('/automation-offers') && (r.ok() || r.status() === 304))
  await openShown(page, team, url, home(page))
  await known
}

/** Three messages that nobody sorted. */
async function messages(team: SpecsTeam, projectId: string, titles = ['The list is slow', 'Ten seconds for the list', 'The export has no dates']): Promise<void> {
  for (const title of titles) await clientOf(team).call('specs.feedback.submit', { params: { orgId: team.orgId, projectId }, body: { title, body: 'With a hundred items.' } }, { idempotencyKey: crypto.randomUUID() })
}

test('SWI-1: each moment is offered once, with why and what it costs: messages, a changed requirement, a merge; one a day, two weeks quiet, never again; keyboard, every width, light and dark; off as before', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const client = clientOf(team)
  await connectModel(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const demo = await demoOf(team, fakeGithub)
  const project = await createProject(team, { name: 'Order app', key: 'ORD', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const at = { orgId: team.orgId, projectId: project.id }
  const url = specsPaths.project(team.orgSlug, 'ORD')
  const [owner, eddie, vic] = [team.owner.page, team.people[EDDIE]!.page, team.people[VIC]!.page]
  const list = async () => (await client.call('specs.automations.list', { params: at })).items

  // somebody new sees nothing in the first ten minutes, also when there is something to offer
  await messages(team, project.id)
  for (const page of [owner, eddie]) await visit(page, team, url)
  await openShown(vic, team, url, home(vic))
  for (const page of [owner, eddie, vic]) await expect(offers(page)).toHaveCount(0)
  await later(team, '15 minutes')

  // messages that nobody sorted
  await reloadShown(eddie, team, card(eddie, 'sort'))
  await expect(offers(eddie).getByRole('heading', { level: 2 })).toHaveText('One thing can look after itself from now on')
  await expect(card(eddie, 'sort').getByRole('heading', { level: 3 })).toHaveText(NAME.sort)
  await expect(card(eddie, 'sort').locator('[data-offer-because]')).toHaveText('Offered now because: 3 messages have arrived, and none is sorted yet.')
  await expect(card(eddie, 'sort').locator('[data-offer-cost]')).toContainText('It stops at $20 a month.')
  await expect(card(eddie, 'sort').locator('[data-offer-cost]')).toContainText('It starts with the 3 newest messages')
  await expect(card(eddie, 'sort').getByRole('button')).toHaveText(['Switch it on', 'Try it once first', 'Not now', 'Never here'])
  await expectNoSeriousViolations(eddie)
  // a Viewer, who can switch nothing on, is asked nothing
  await reloadShown(vic, team, home(vic))
  await expect(offers(vic)).toHaveCount(0)

  // a second moment, the same day: it waits until tomorrow
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  const documents = Object.fromEntries(spec.documents.map((d) => [d.kind, d.id]))
  await seedDocuments(team, [
    { document: documents.requirements!, markdown: '# Saved basket\n\n## Requirements\n\n### Requirement 1: The basket stays\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL keep a saved basket for 90 days\n' },
    { document: documents.design!, markdown: '# Saved basket\n\n## Overview\n\nThe job deletes the baskets that nobody opened for 90 days.\n' },
  ])
  await writeFromOutside(team, { project, spec, documents }, 'requirements', team.owner.email, 'A saved basket is kept for a year.')
  await expect.poll(async () => (await client.call('specs.automations.offers', { params: at })).offers.map((o) => o.offer), { timeout: 20_000 }).toEqual(['sort'])
  await reloadShown(eddie, team, card(eddie, 'sort'))
  await expect(offers(eddie)).toHaveAttribute('data-offers', '1')
  await later(team, '25 hours')
  await reloadShown(eddie, team, card(eddie, 'design'))
  await expect(offers(eddie).getByRole('heading', { level: 2 })).toHaveText('Two things can look after themselves from now on')
  await expect(card(eddie, 'design').locator('[data-offer-because]')).toHaveText(/^Offered now because: “Saved basket” was changed .+, after its design was written\.$/)

  // code is merged that a page names
  await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: demo.id } })
  const design = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'system_design', name: 'todo', title: 'Todo service', scope: 'service' } })
  await seedDocument(team, design.id, '# Todo service\n\nThe items are in [todo](/src/todo.ts).\n')
  await client.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: design.id }, body: { exportPath: '.nexgile/steering/design-todo-service.md' } })
  await expect.poll(async () => (await client.call('specs.designDocs.links', { params: { orgId: team.orgId, documentId: design.id } })).items.map((l) => l.href), { timeout: 30_000, intervals: [500] }).toEqual(['/src/todo.ts'])
  await fakeGithub.pushCommit(demo.fullName, { 'src/todo.ts': 'export const LIMIT = 100\n' }, 'Change the todo code')
  expect((await fakeGithub.sendWebhook('push', undefined, { repo: demo.fullName })).status).toBeLessThan(300)
  await later(team, '25 hours')
  await expect(async () => {
    await reloadShown(eddie, team, home(eddie))
    await expect(card(eddie, 'compare')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 60_000 })
  await expect(offers(eddie).getByRole('heading', { level: 2 })).toHaveText('Three things can look after themselves from now on')
  await expect(card(eddie, 'compare').locator('[data-offer-because]')).toContainText(`code was merged in ${demo.fullName}`)
  await expect(card(eddie, 'compare').locator('[data-offer-because]')).toContainText('and 1 page names its files.')
  await expect(offers(eddie).locator('[data-offer]')).toHaveCount(3)

  // every width, light and dark, a finger
  const size = eddie.viewportSize()!
  for (const width of [1440, 1280, 768, 640, 390, 320]) {
    await eddie.setViewportSize({ width, height: 900 })
    await expect.poll(() => sideways(eddie), { message: `no sideways scroll at ${width} px` }).toEqual([])
    if (width < 640) for (const button of await offers(eddie).getByRole('button').all()) expect((await button.boundingBox())!.height, `the height of a button at ${width} px`).toBeGreaterThanOrEqual(44)
  }
  await eddie.setViewportSize(size)
  for (const colorScheme of ['dark', 'light'] as const) {
    await eddie.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(eddie)
  }

  // the page Automations says of each line that is off what it would have done
  await openShown(owner, team, `${url}/automations`, line(owner, 'sort'))
  await expect(line(owner, 'sort').locator('[data-line-would]')).toContainText('Would have sorted 3 messages this month')
  await expect(line(owner, 'compare').locator('[data-line-would]')).toContainText('Would have compared 1 merge this month')
  await expect(line(owner, 'weekly').locator('[data-line-would]')).toHaveCount(0)

  // Never here by keyboard: it is gone for everybody, and the place says where it can still be switched on
  await openShown(owner, team, url, home(owner))
  await press(eddie, 'compare', 'never').focus()
  await eddie.keyboard.press('Enter')
  await expect(said(eddie)).toBeFocused()
  await expect(said(eddie)).toHaveText(`“${NAME.compare}” is not offered here again. You can switch it on at any time under Automations.`)
  await expect(card(eddie, 'compare')).toHaveCount(0)
  await expect(said(eddie).getByRole('link')).toHaveAttribute('href', `${url}/automations`)

  // Not now: two weeks quiet for everybody, then once more with that reason
  await press(eddie, 'design', 'not_now').click()
  await expect(said(eddie)).toHaveText(`“${NAME.design}” is offered again in two weeks. Until then you find it under Automations.`)
  await later(team, '25 hours')
  for (const page of [owner, eddie]) {
    await reloadShown(page, team, card(page, 'sort'))
    await expect(card(page, 'design')).toHaveCount(0)
    await expect(card(page, 'compare')).toHaveCount(0)
  }

  // three seconds and two presses are one answer. The Owner's page, which hears nothing of it for now, still has the card
  let hears: () => void = () => undefined
  const isHeard = new Promise<void>((resolve) => { hears = resolve })
  await owner.route('**/automation-offers', async (route) => {
    await isHeard
    await route.continue()
  })
  let asked = 0
  await eddie.route('**/automation-offers/sort', async (route) => {
    asked++
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue()
  })
  await press(eddie, 'sort', 'yes').dblclick()
  await expect(press(eddie, 'sort', 'yes')).toHaveAttribute('aria-busy', 'true')
  await expect(press(eddie, 'sort', 'not_now')).toBeDisabled()
  await expect(outcome(eddie, 'sort')).toBeVisible({ timeout: 15_000 })
  await expect(outcome(eddie, 'sort')).toContainText(`“${NAME.sort}” is on.`)
  await expect(outcome(eddie, 'sort')).toBeFocused()
  expect(asked, 'one request').toBe(1)
  await eddie.unroute('**/automation-offers/sort')
  const [made] = await list()
  expect([(await list()).length, made!.enabled, made!.recommended?.entryId]).toEqual([1, true, 'triage-feedback'])
  // who comes second is told who was first, and a page that hears of it takes the card away by itself
  consoleGuard.allow(/status of 409/)
  await press(owner, 'sort', 'not_now').click()
  await expect(owner.locator('[data-offer-problem]')).toHaveText('Eddie Editor has switched it on already.')
  hears()
  await expect(card(owner, 'sort')).toHaveCount(0)
  await expect(owner.locator('[data-offer-problem]')).toHaveText('Eddie Editor has switched it on already.')
  await owner.unroute('**/automation-offers')
  // what came of it is Eddie's alone, until they close it
  await expect(outcome(owner, 'sort')).toHaveCount(0)
  await reloadShown(eddie, team, outcome(eddie, 'sort'))
  await outcome(eddie, 'sort').getByRole('button').click()
  await expect(outcome(eddie, 'sort')).toHaveCount(0)
  await reloadShown(eddie, team, home(eddie))
  await expect(offers(eddie)).toHaveCount(0)

  await twoWeeksLater(team)
  await later(team, '25 hours')
  await reloadShown(eddie, team, card(eddie, 'design'))
  await expect(offers(eddie).locator('[data-offer]')).toHaveCount(1)

  // the activity says who decided what
  await openShown(owner, team, url, home(owner))
  await expect(owner.locator('[data-activity-list], [data-project-activity]').first()).toBeVisible()

  // somebody of another organisation finds nothing
  const gus = await signedInRequestContext('member@globex.test')
  try {
    const other = platformClient(gus.request)
    await expect(other.call('specs.automations.offers', { params: at })).rejects.toMatchObject({ status: 404 })
    await expect(other.call('specs.automations.answerOffer', { params: { ...at, offer: 'design' }, body: { number: 1, answer: 'yes' } })).rejects.toMatchObject({ status: 404 })
  } finally {
    await gus.request.dispose()
  }

  // with the switch off the page is as it was
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  await expect(async () => {
    await reloadShown(eddie, team, home(eddie))
    await expect(offers(eddie)).toHaveCount(0, { timeout: 1_000 })
  }).toPass({ timeout: 45_000 })
  await openShown(owner, team, `${url}/automations`, line(owner, 'design'))
  await expect(owner.locator('[data-line-would]')).toHaveCount(0)
})

test('SWI-1: a repository was just connected: the home asks once, with its two ticks and the third answer; Never here holds everywhere; without an AI connection nothing is offered', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const client = clientOf(team)
  const page = team.owner.page
  const demo = await demoOf(team, fakeGithub)
  const project = await createProject(team, { name: 'Todo lists', key: 'TOD', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const at = { orgId: team.orgId, projectId: project.id }
  const url = specsPaths.project(team.orgSlug, 'TOD')
  const question = page.locator('[data-checks-offer="home"]')
  await messages(team, project.id)
  await visit(page, team, url)
  await later(team, '15 minutes')
  await visit(page, team, url)
  await expect(offers(page)).toHaveCount(0)

  await connectModel(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: demo.id } })
  const design = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'system_design', name: 'todo', title: 'Todo service', scope: 'service' } })
  await seedDocument(team, design.id, '# Todo service\n\nThe items are in [todo](/src/todo.ts).\n')
  await client.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: design.id }, body: { exportPath: '.nexgile/steering/design-todo-service.md' } })
  await reloadShown(page, team, card(page, 'sort'))
  await later(team, '25 hours')
  await expect(async () => {
    await reloadShown(page, team, home(page))
    await expect(question).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 45_000 })
  await expect(offers(page).getByRole('heading', { level: 2 })).toHaveText('Two things can look after themselves from now on')
  await expect(question.getByRole('heading', { level: 3 })).toHaveText('Shall I tell you when code and documents say different things?')
  await expect(question.locator('[data-checks-answer]')).toHaveText(['Yes', 'Only on pull requests', 'Not now', 'Never here'])
  await expectNoSeriousViolations(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(() => sideways(page), { message: `no sideways scroll at ${width} px` }).toEqual([])
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await question.locator('[data-checks-answer="never"]').click()
  await expect(page.locator('[data-checks-said="never"]')).toBeFocused()
  await expect(question).toHaveCount(0)
  await reloadShown(page, team, card(page, 'sort'))
  await expect(question).toHaveCount(0)
  // the same question under the repositories: answered as well
  await openShown(page, team, specsPaths.settings(team.orgSlug, 'TOD', 'repositories'), page.locator('[data-repository-name]'))
  await expect(page.locator('[data-checks-offer]')).toHaveCount(0)
})

test('SWI-1: who starts a run over the whole code ticks what keeps its documents true; the run starts, and what cannot be switched on is said', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
  test.setTimeout(240_000)
  // one of the two that are ticked meets a server that is away
  consoleGuard.allow(/automation-lines\/design|ERR_NETWORK_CHANGED/)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  // a run that is planned without the switch waits for its start, and reads nothing before
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  const client = clientOf(team)
  await connectModel(team, await scriptedModel(() => undefined, { reply: 'ok' }), { inputPrice: 0.3, cachedInputPrice: 0.006, outputPrice: 1.2 })
  const demo = await demoOf(team, fakeGithub)
  await fakeGithub.pushCommit(demo.fullName, Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`src/billing/part${i + 1}.ts`, `export const part${i + 1} = ${i + 1}\n`])), 'The old system')
  const project = await createProject(team, { name: 'The old system', key: 'OLD', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const at = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: demo.id } })
  await client.call('specs.recovery.create', { params: at, body: { filesPerArea: 30, budgetUsd: 5 } })
  const url = `${specsPaths.project(team.orgSlug, 'OLD')}/recovery`
  const page = team.owner.page
  const start = page.locator('[data-recovery-press="start"]')
  const dialog = page.locator('dialog[open]')
  const ticks = dialog.locator('[data-first-week-choose]')

  // switched off, the dialog is the one from before
  await openShown(page, team, url, page.locator('[data-recovery-run-state="planned"]'))
  await start.click()
  await expect(dialog).toContainText('$5.00')
  await expect(dialog.locator('[data-first-week]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  await reloadShown(page, team, start)
  await start.focus()
  await page.keyboard.press('Enter')
  await expect(ticks).toHaveCount(3)
  for (const id of ['compare', 'design', 'sort'] as const) {
    await expect(dialog.getByRole('checkbox', { name: NAME[id] })).not.toBeChecked()
    await expect(dialog.locator(`[id="${await dialog.getByRole('checkbox', { name: NAME[id] }).getAttribute('aria-describedby')}"] [data-first-week-cost]`)).toContainText('$')
  }
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => sideways(page), { message: 'no sideways scroll at 320 px' }).toEqual([])
  await page.setViewportSize({ width: 1280, height: 900 })

  // two are ticked with the keyboard; the sum follows
  for (const id of ['design', 'sort'] as const) {
    await dialog.getByRole('checkbox', { name: NAME[id] }).focus()
    await page.keyboard.press('Space')
  }
  await expect(dialog.locator('[data-first-week-sum]')).toContainText('$')
  await page.route('**/automation-lines/design', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Away' } }) }))
  await page.locator('[data-recovery-save]').click()
  await expect(dialog).toHaveCount(0, { timeout: 30_000 })
  await expect(page.locator('[data-recovery-run-state="running"]')).toBeVisible()
  await expect(page.locator('[data-first-week-said="1"]')).toContainText(NAME.sort)
  await expect(page.locator('[data-first-week-failed="design"]')).toContainText(NAME.design)
  await expect.poll(async () => (await client.call('specs.automations.overview', { params: at })).lines.filter((l) => l.on).map((l) => l.id)).toEqual(['sort'])
  await client.call('specs.recovery.stop', { params: { ...at, runId: (await client.call('specs.recovery.list', { params: at })).items[0]!.id } })
})

test('@speed SWI-1: a name of 200 signs, a slow server and one that says no, two tabs, Back, a reload in the middle: nothing begins twice, nothing is lost; with 1,000 messages the home shows its offer at once', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [])
  const page = team.owner.page
  consoleGuard.allow(/automation-offers\/design|ERR_NETWORK_CHANGED/)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const client = clientOf(team)
  await connectModel(team, await scriptedModel(() => undefined, { reply: 'It fits.' }))
  const project = await createProject(team, { name: 'Rückgaben', key: 'RET' })
  const at = { orgId: team.orgId, projectId: project.id }
  const url = specsPaths.project(team.orgSlug, 'RET')
  const name = `<b>Rückgabe</b> 🛒 مرحبا بالعالم ${'Größenüberschreitungsnachweis'.repeat(8)}`.slice(0, 200)
  const spec = await createSpec(team, project.id, { name, type: 'feature' })
  const documents = Object.fromEntries(spec.documents.map((d) => [d.kind, d.id]))
  await seedDocuments(team, [
    { document: documents.requirements!, markdown: '# Returns\n\n## Requirements\n\n### Requirement 1: Taken back\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL take a parcel back for 30 days\n' },
    { document: documents.design!, markdown: '# Returns\n\n## Overview\n\nThe label is valid for 30 days.\n' },
  ])
  await writeFromOutside(team, { project, spec, documents }, 'requirements', team.owner.email, 'A parcel is taken back for 60 days.')
  await visit(page, team, url)
  await later(team, '15 minutes')
  await reloadShown(page, team, card(page, 'design'))

  // the name as it was typed, in every width and theme, also at twice the size
  await expect(card(page, 'design').locator('[data-offer-because]')).toContainText(`“${name}” was changed`)
  await expect(card(page, 'design').locator('b')).toHaveCount(0)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page, { include: 'main' })
  }
  for (const width of [320, 390, 640, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => sideways(page), { message: `no sideways scroll at ${width} px` }).toEqual([])
  }

  // the answer takes its time, and then it is no: it says so where the card is, and the same button tries again
  const second = await page.context().newPage()
  await openShown(second, team, url, card(second, 'design'))
  let asked = 0
  await page.route('**/automation-offers/design', async (route) => {
    asked++
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'It broke' } }) })
  })
  await press(page, 'design', 'yes').focus()
  await page.keyboard.press('Enter')
  await expect(press(page, 'design', 'yes')).toHaveAttribute('aria-busy', 'true')
  for (const what of ['yes', 'try', 'not_now', 'never'] as const) await expect(press(page, 'design', what)).toBeDisabled()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-offer-problem="design"]')).toBeFocused({ timeout: 15_000 })
  await expect(page.locator('[data-offer-problem="design"]')).not.toBeEmpty()
  expect(asked).toBe(1)
  await expect(card(page, 'design')).toBeVisible()
  expect((await client.call('specs.automations.list', { params: at })).items).toEqual([])
  await page.unroute('**/automation-offers/design')

  // the page is loaded again while the answer is on its way: it counted, once, and the other tab follows by itself
  await page.route('**/automation-offers/design', async (route) => {
    const response = await route.fetch()
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await route.fulfill({ response }).catch(() => undefined)
  })
  await press(page, 'design', 'yes').click()
  await expect.poll(async () => (await client.call('specs.automations.list', { params: at })).items.map((a) => a.enabled)).toEqual([true])
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await reloadShown(page, team, outcome(page, 'design'))
  await expect(outcome(second, 'design')).toBeVisible({ timeout: 30_000 })
  for (const tab of [page, second]) await expect(card(tab, 'design')).toHaveCount(0)
  const automation = (await client.call('specs.automations.list', { params: at })).items[0]!
  expect((await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId: automation.id }, query: { limit: 25 } })).items).toHaveLength(1)
  await second.close()
  await page.goto(`${url}/automations`)
  await expect(line(page, 'design')).toBeVisible()
  await page.goBack()
  await expect(outcome(page, 'design')).toBeVisible()
  await page.goForward()
  await expect(line(page, 'design')).toBeVisible()

  // a thousand messages that nobody sorted
  await systemSql(`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter) select gen_random_uuid(), '${team.orgId}', '${project.id}', n, 'Message ' || n, 'With a hundred items.', 'member', '{"kind":"member","userId":"${team.owner.userId}"}'::jsonb from generate_series(1, 1000) n`)
  await later(team, '25 hours')
  await reloadShown(page, team, line(page, 'design'))
  const homeLink = `nav a[href="${url}"]`
  await expect(page.locator(homeLink).first()).toBeVisible()
  const { value: times } = await alone(async () => {
    const times: number[] = []
    for (let i = 0; i < 12; i++) {
      times.push(await pressToShown(page, homeLink, '[data-offer="sort"]'))
      await page.goBack()
      await expect(line(page, 'design')).toBeVisible()
    }
    return times
  })
  console.log(`[swi-1] from the press on Home to its offer, with 1,000 messages: ${times.join(', ')} ms; p95 ${percentile(times, 0.95)} ms`)
  if (await budgetCounts(page)) expect(percentile(times, 0.95)).toBeLessThan(1_000)
  await page.locator(homeLink).first().click()
  await expect(card(page, 'sort').locator('[data-offer-because]')).toHaveText('Offered now because: 1,000 messages have arrived, and none is sorted yet.')
  await expect(card(page, 'sort').locator('[data-offer-cost]')).toContainText('It starts with the 10 newest messages')
})

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('SWI-1: Try it once first sorts the messages and leaves nothing on; Switch it on starts at once, and the next message is sorted by itself', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(600_000)
    const team = await specsTeam(browser, [])
    await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
    const client = clientOf(team)
    await connectModel(team, await scriptedModel(() => undefined, { reply: 'Nothing is like it yet.' }))
    const project = await createProject(team, { name: 'Order app', key: 'TRY' })
    const at = { orgId: team.orgId, projectId: project.id }
    const page = team.owner.page
    const url = specsPaths.project(team.orgSlug, 'TRY')
    await messages(team, project.id)
    await visit(page, team, url)
    await later(team, '15 minutes')
    await reloadShown(page, team, card(page, 'sort'))

    await press(page, 'sort', 'try').click()
    await expect(outcome(page, 'sort')).toHaveAttribute('data-offer-state', 'going', { timeout: 15_000 })
    await expect(outcome(page, 'sort')).toContainText(en('specs.automations.offers.outcome.tried', { name: en('specs.automations.lines.sort.name') }))
    const automation = async () => (await client.call('specs.automations.list', { params: at })).items[0]!
    expect((await automation()).enabled).toBe(false)
    const runs = async () => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId: (await automation()).id }, query: { limit: 25 } })).items
    expect((await runs()).map((r) => r.test)).toEqual([true, true, true])
    // the page follows by itself until it is done; the offer stands beside it
    await expect(outcome(page, 'sort')).toHaveAttribute('data-offer-state', 'done', { timeout: 300_000 })
    await expect(card(page, 'sort')).toBeVisible()
    expect((await runs()).map((r) => r.status)).toEqual(['succeeded', 'succeeded', 'succeeded'])
    // a new message starts nothing
    await messages(team, project.id, ['The list is slow again'])

    await press(page, 'sort', 'yes').click()
    await expect(outcome(page, 'sort')).toContainText(`“${NAME.sort}” is on.`, { timeout: 15_000 })
    await expect(card(page, 'sort')).toHaveCount(0)
    expect((await automation()).enabled).toBe(true)
    await expect(outcome(page, 'sort')).toHaveAttribute('data-offer-state', 'done', { timeout: 300_000 })
    const before = (await runs()).length
    await messages(team, project.id, ['And the list on the phone'])
    // one run for the new message, and none for a message that the first work has sorted
    await expect.poll(async () => (await runs()).length, { timeout: 60_000 }).toBe(before + 1)
    await outcome(page, 'sort').locator('[data-offer-look]').scrollIntoViewIfNeeded()
    await outcome(page, 'sort').locator('[data-offer-look]').click()
    await expect(page).toHaveURL(/\/automations\/runs/)
  })
})
