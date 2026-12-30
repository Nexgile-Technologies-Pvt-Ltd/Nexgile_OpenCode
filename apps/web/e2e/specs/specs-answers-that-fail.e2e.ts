/**
 * QAL-3: what a page of a project says when an answer of the server does not come.
 *
 * - Its own list cannot be read: a sentence stands in the page, and stays there. A toast alone goes away after seven
 *   seconds and leaves a page with nothing but a button. One press of that button reads the list again.
 * - A list beside it cannot be read: what is there is shown, and the page says what is missing. Scope opened the board of
 *   another part of the plan without a word, What happened called each document "A document", Work said that the project
 *   has no phases, and Ask the agent that nobody asked anything yet.
 * - An answer that a person may not have is not a fault: nothing is said about it.
 * - A laptop without a network: what a page heard of and asked for in vain is there once the network is.
 */
import type { Locator, Page, Route } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, specsPaths, test } from './support/specs-fixtures.ts'

test.skip(!localStack(), NEEDS_LOCAL_STACK)

const EDITOR = 'editor@acme.test'

/** The pages of a project, and the read that each lives from. */
const PAGES: ReadonlyArray<readonly [path: string, read: string]> = [
  ['/requirements', 'specs'],
  ['/features', 'features/tree'],
  ['/product', 'documents'],
  ['/tests', 'test-cases'],
  ['/tests/runs', 'test-runs'],
  ['/tests/bugs', 'test-bugs'],
  ['/feedback/themes', 'themes'],
  ['/open-points', 'open-points'],
  ['/topics', 'topics'],
  ['/sources-to-check', 'sources-to-check'],
  ['/security', 'security-findings'],
  ['/history?show=versions', 'versions'],
  ['/demands', 'demand-lists'],
  ['/changes', 'change-requests'],
  ['/releases', 'releases'],
  ['/scope', 'scope'],
  ['/ask', 'agent-chats'],
  ['/question-sets', 'question-sets'],
  ['/history', 'activity'],
]

const main = (page: Page) => page.locator('main')
const again = (page: Page) => main(page).getByRole('button', { name: en('specs.project.retry'), exact: true })
const readOf = (projectId: string, read: string) => new RegExp(`/spec-projects/${projectId}/${read}(\\?|$)`)
const refuse = (status: number, code: string) => (route: Route) =>
  route.request().method() === 'GET' ? route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message: 'made up' } }) }) : route.fallback()
/** The press from which on the answers at `ats` come. Not before it: a page also reads again by itself, when its line to the server opens, and then there is nothing left to press. */
const pressAndAnswer = async (page: Page, button: Locator, ...ats: RegExp[]) => {
  await page.evaluate(() => {
    const at = window as unknown as { pressed: boolean }
    at.pressed = false
    document.addEventListener('click', () => (at.pressed = true), { capture: true, once: true })
  })
  // stays for the pages after this one, which have no press to wait for: taken away now, it would drop the answer that is on its way
  const waits = () => page.evaluate(() => (window as unknown as { pressed?: boolean }).pressed === false).catch(() => false)
  for (const at of ats) await page.route(at, async (route) => ((await waits()) ? refuse(500, 'internal')(route) : route.continue()))
  await button.click()
}

for (const part of [0, 1, 2])
  test(`a page whose list cannot be read says so in the page, and one press reads it again (${part + 1} of 3)`, async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
    await createSpec(team, project.id, { name: 'Pay later', type: 'feature' })
    team.owner.consoleGuard.allow(/status of 500/)
    for (const [path, read] of PAGES.filter((_, i) => i % 3 === part))
      await test.step(path, async () => {
        const at = readOf(project.id, read)
        await page.route(at, refuse(500, 'internal'))
        await page.goto(`${specsPaths.project(team.orgSlug, 'SHOP')}${path}`)
        await expect(again(page).first()).toBeVisible({ timeout: 30_000 })
        const said = main(page).getByRole('alert').filter({ hasText: en('specs.project.errors.unexpected') })
        await expect(said.first()).toBeVisible()
        // never both: a list that is not known is not an empty one
        await expect(main(page).locator('[data-place-empty]')).toHaveCount(0)
        await pressAndAnswer(page, again(page).first(), at)
        await expect(said).toHaveCount(0)
        await expect(again(page)).toHaveCount(0)
      })
  })

test('Scope says which half of its choice is missing, and reads it again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  const spec = await createSpec(team, project.id, { name: 'Pay later', type: 'feature' })
  const { release } = await clientOf(team).call('specs.releases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Winter release', kind: 'release', date: '2030-01-15' } })
  const scope = `${specsPaths.project(team.orgSlug, 'SHOP')}/scope`
  const missing = page.locator('[data-scope-missing]')
  const board = (of: string) => page.locator(`[data-scope-board="${of}"]`)
  const choice = page.locator('[data-scope]').getByRole('combobox').first()
  team.owner.consoleGuard.allow(/status of (500|403)/)

  await test.step('without the releases a spec is open, and the page says that they are missing', async () => {
    const at = readOf(project.id, 'releases')
    await page.route(at, refuse(500, 'internal'))
    await page.goto(scope)
    await expect(board(`spec:${spec.id}`)).toBeVisible({ timeout: 30_000 })
    await expect(missing).toContainText(en('specs.scope.releasesMissing'))
    await expectNoSeriousViolations(page)
    // still not there: it is still said
    await missing.getByRole('button').click()
    await expect(missing).toBeVisible()
    await pressAndAnswer(page, missing.getByRole('button'), at)
    await expect(missing).toHaveCount(0)
    await expect(board(`release:${release.id}`)).toBeVisible()
  })

  await test.step('without the specs the release is open, and the page says that they are missing', async () => {
    const at = readOf(project.id, 'specs')
    await page.route(at, refuse(500, 'internal'))
    await page.goto(scope)
    await expect(board(`release:${release.id}`)).toBeVisible({ timeout: 30_000 })
    await expect(missing).toContainText(en('specs.scope.specsMissing'))
    await pressAndAnswer(page, missing.getByRole('button'), at)
    await expect(missing).toHaveCount(0)
    await expect(choice.locator('option', { hasText: 'Pay later' })).toHaveCount(1)
  })

  await test.step('without both there is one sentence, and one press reads both', async () => {
    for (const read of ['specs', 'releases']) await page.route(readOf(project.id, read), refuse(500, 'internal'))
    await page.goto(scope)
    await expect(again(page)).toHaveCount(1, { timeout: 30_000 })
    await expect(missing).toHaveCount(0)
    await pressAndAnswer(page, again(page), readOf(project.id, 'specs'), readOf(project.id, 'releases'))
    await expect(board(`release:${release.id}`)).toBeVisible()
    await expect(again(page)).toHaveCount(0)
  })

  await test.step('releases that a person may not see are no fault', async () => {
    const at = readOf(project.id, 'releases')
    await page.route(at, refuse(403, 'forbidden'))
    await page.goto(scope)
    await expect(board(`spec:${spec.id}`)).toBeVisible({ timeout: 30_000 })
    await expect(missing).toHaveCount(0)
    await page.unroute(at)
  })
})

test('What happened says when it cannot name the documents, and names them after one press', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  const spec = await createSpec(team, project.id, { name: 'Pay later', type: 'feature' })
  await clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId: spec.documents[0]!.id }, body: { name: 'Before the review' } })
  team.owner.consoleGuard.allow(/status of (500|403)/)
  const missing = page.locator('[data-history-names-missing]')
  const row = page.locator('[data-history-row]').first()
  const at = readOf(project.id, 'specs')

  await page.route(at, refuse(500, 'internal'))
  await page.goto(`${specsPaths.project(team.orgSlug, 'SHOP')}/history?show=versions`)
  await expect(row).toContainText(en('specs.versions.timeline.unknownDocument'), { timeout: 30_000 })
  await expect(missing).toContainText(en('specs.versions.timeline.namesMissing'))
  await expectNoSeriousViolations(page)
  await pressAndAnswer(page, missing.getByRole('button'), at)
  await expect(row).toContainText('Pay later')
  await expect(missing).toHaveCount(0)

  // the documents of the project beside those of its specs
  const params = { orgId: team.orgId, projectId: project.id }
  const { id } = await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'product', name: 'product', title: 'Who buys here' } })
  await clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId: id }, body: { name: 'First words' } })
  await page.route(readOf(project.id, 'documents'), refuse(500, 'internal'))
  await page.reload()
  await expect(missing).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-history-row]', { hasText: 'Pay later' }).first()).toBeVisible()
  await pressAndAnswer(page, missing.getByRole('button'), readOf(project.id, 'documents'))
  await expect(row).toContainText('Who buys here')
  await expect(missing).toHaveCount(0)

  // every line has its name: a list that nobody misses is not spoken of
  await page.route(readOf(project.id, 'contracts'), refuse(500, 'internal'))
  await page.reload()
  await expect(row).toContainText('Who buys here', { timeout: 30_000 })
  await expect(missing).toHaveCount(0)
  await page.unroute(readOf(project.id, 'contracts'))

  // nor is one that the person may not see
  await page.route(readOf(project.id, 'documents'), refuse(403, 'forbidden'))
  await page.reload()
  await expect(row).toContainText(en('specs.versions.timeline.unknownDocument'), { timeout: 30_000 })
  await expect(missing).toHaveCount(0)
})

test('Work does not say that a project has no phases when they could not be read', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  const params = { orgId: team.orgId, projectId: project.id }
  await clientOf(team).call('specs.phases.create', { params, body: { name: 'Foundation', startDate: null, targetDate: null } })
  await clientOf(team).call('specs.workItems.create', { params, body: { title: 'Keep the basket' } })
  team.owner.consoleGuard.allow(/status of 500/)
  const failed = page.locator('[data-phases-failed]')
  const at = readOf(project.id, 'phases')
  await page.route(at, refuse(500, 'internal'))
  for (const view of ['items', 'items/board', 'items/roadmap']) {
    await page.goto(`${specsPaths.project(team.orgSlug, 'SHOP')}/${view}`)
    await expect(failed).toContainText(en('specs.views.phases.failed'), { timeout: 30_000 })
    await expect(page.getByText('Keep the basket').first()).toBeVisible()
    await expect(page.locator('[data-offer-phases]')).toHaveCount(0)
  }
  await page.goto(`${specsPaths.project(team.orgSlug, 'SHOP')}/items`)
  await expect(failed).toBeVisible({ timeout: 30_000 })
  await expectNoSeriousViolations(page)
  await pressAndAnswer(page, failed.getByRole('button'), at)
  await expect(failed).toHaveCount(0)
  await expect(page.locator('main')).toContainText('Foundation')
})

test('what others did while a laptop had no network shows once it is back, without a reload', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const { page, consoleGuard } = team.owner
  // what the pages ask for while there is no network
  consoleGuard.allow(OFFLINE_ERRORS)
  const others = clientOf(team, team.people[EDITOR])
  const params = { orgId: team.orgId, projectId: project.id }
  const work = await others.call('specs.workItems.create', { params, body: { title: 'Print the label' } })
  const home = specsPaths.project(team.orgSlug, 'SHOP')
  const tests = await page.context().newPage()
  const requirements = await page.context().newPage()
  await page.goto(`${home}/items/board`)
  await tests.goto(`${home}/tests`)
  await requirements.goto(`${home}/requirements`)
  await expect(main(page)).toContainText('Print the label')
  await expect(main(tests).locator('[data-place-empty]')).toBeVisible()
  await expect(main(requirements).locator('[data-place-empty]')).toBeVisible()

  await page.context().setOffline(true)
  await others.call('specs.workItems.update', { params: { orgId: team.orgId, key: work.key }, body: { version: work.version, title: 'Print two labels' } })
  await others.call('specs.testCases.create', { params, body: { title: 'Two labels are printed', steps: [{ action: 'Print', expected: 'Two labels' }] } })
  await others.call('specs.specs.create', { params, body: { name: 'Labels for returns', type: 'feature' } })
  // long enough for the pages to hear of it and to ask in vain, as they do where the stream is the last to go
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  await expect(main(page)).toContainText('Print the label')

  await page.context().setOffline(false)
  await expect(main(page)).toContainText('Print two labels', { timeout: 10_000 })
  await expect(main(tests)).toContainText('Two labels are printed', { timeout: 10_000 })
  await expect(main(requirements)).toContainText('Labels for returns', { timeout: 10_000 })
})
