/**
 * The page of one agent and the agents of other platforms (LIB-1, behind `studio.gaps.lib`) on the local stack, with a made-up Runtime that signs
 * as the real one does:
 *
 * - An agent of a signed release at work: that it answers, what it did in 30 days, what uses it, its tests and its versions; then no answer, a
 *   Runtime that is silent, and a release that needs somebody who answers.
 * - An agent of another platform: by hand, by the text of its card, changed by two people at once, and taken off the list. What was typed
 *   stays over a refusal, a lost answer and a reload.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import { MadeUpRuntime } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { makeProject } from './support/projects.ts'
import { agentFile, dialog, filterBy, names, note, openRegistry, registryOf, rowOf, rows } from './support/registry.ts'
import { as, EDITOR, publishedRelease, releasesPath } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'lib', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'lib', false)
  await leaveStudio(page, org)
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const part = (page: Page, name: string) => page.locator(`[data-agent-part="${name}"]`)
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const openAgent = async (page: Page, org: StudioOrg, projectId: string, agent: string) => {
  await page.goto(`/o/${org.slug}/studio/agents/${projectId}/${agent}`)
  await expect(page.locator(`[data-studio-agent="${agent}"][data-ready]`)).toBeVisible()
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

async function runtimeWith(request: APIRequestContext, org: StudioOrg, name: string, active: object[]): Promise<MadeUpRuntime> {
  const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
  const runtime = new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  expect((await runtime.pair(pairing.code)).status).toBe(200)
  runtime.areas = [{ id: 'finance', isTest: false, open: 1, active }]
  await runtime.news()
  return runtime
}

test('an agent at work: it answers, what it did, what uses it; then no answer, a silent Runtime, and a release that needs an owner', async ({ page, org, addMember }) => {
  test.slow()
  const { project, release } = await publishedRelease(page, org, addMember)
  const which = { package: release.package, agent: 'letter-reader' }
  const runtime = await runtimeWith(page.request, org, 'Kiel', [{ package: release.package, version: release.version, digest: release.digest }])
  const tell = async (answers: boolean) => {
    const sent = await runtime.agents({
      days: [2, 1, 0].map((days) => ({ ...which, day: ago(days * 1_440).slice(0, 10), runs: 100, failed: days, costUsd: '1.5' })),
      areas: { finance: [{ ...which, lastUsedAt: ago(3), asked: { at: ago(1), since: ago(90), answers, tookMs: 812 }, problem: answers ? null : 'timeout' }] },
    })
    expect(sent.status).toBe(200)
  }
  await tell(true)

  await openRegistry(page, org)
  const row = rows(page).first()
  await expect(row).toHaveAttribute('data-row-state', 'answers')
  await expect(row).toContainText('Kiel, finance 1.0.0')
  await expect(row).toContainText('0.8 s')
  await expect(row).toContainText('300')
  await names(page).first().click()
  await expect(page.locator('[data-studio-agent="letter-reader"][data-ready]')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(part(page, 'work').locator('[data-agent-figure="runs"]')).toContainText('300')
  await expect(part(page, 'work').locator('[data-agent-figure="failed"]')).toContainText('1 %')
  await expect(part(page, 'work').locator('[data-agent-figure="cost"]')).toContainText('$4.50')
  await expect(part(page, 'places')).toContainText('0.8 s')
  await expect(part(page, 'used-by').getByRole('link')).toHaveCount(1)
  await expect(part(page, 'tests')).toContainText(en('studio.registry.page.testsPassed'))
  await expect(page.locator('[data-agent-version="1.0.0"]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'at-work')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await openAgent(page, org, project.id, 'letter-reader')
    await expectNoSidewaysScroll(page, `an agent at ${width} px`)
  }
  await expectAccessible(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  await part(page, 'noted').locator('[data-note="tags"]').click()
  await dialog(page, 'registry-tags').locator('[data-note-tag]').fill('pilot')
  await dialog(page, 'registry-tags').locator('button[type="submit"]').click()
  await expect(part(page, 'noted')).toContainText('pilot')
  await expect(part(page, 'noted')).toContainText('Olivia Owner')

  await tell(false)
  await openAgent(page, org, project.id, 'letter-reader')
  await expect(part(page, 'places')).toContainText(en('studio.registry.why.timeout'))
  await openRegistry(page, org, { state: 'no_answer' })
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText(/No answer since (\w+ )?\d/) // with its day, when that was yesterday

  // The Runtime says nothing for longer than five minutes: everything stands there with its age
  await page.route(/\/studio\/registry(\?|$)/, async (route) => {
    const answer = await route.fetch()
    const said = (await answer.json()) as { items: Array<{ state: string; heardAt: string | null }> }
    for (const item of said.items) Object.assign(item, { state: 'not_heard', heardAt: ago(42) })
    await route.fulfill({ response: answer, json: said })
  })
  await openRegistry(page, org)
  await expect(rows(page).first()).toContainText(/Nothing heard since (\w+ )?\d/)
  await page.unroute(/\/studio\/registry(\?|$)/)

  // An Owner wants that somebody answers for each agent
  await openRegistry(page, org)
  await page.locator('[data-owners-needed]').check()
  await expect.poll(async () => (await platformClient(page.request).call('studio.registry.list', { params: { orgId: org.id }, query: {} })).ownersNeeded).toBe(true)
  await page.goto(releasesPath(org, project))
  const check = page.locator('[data-need="owners"]')
  await expect(check).toBeVisible()
  await shot(page, 'needs-owner')
  await check.getByRole('link').first().click()
  await expect(rows(page)).toHaveCount(1)
  await rows(page).first().locator('[data-choose-agent]').check()
  await page.locator('[data-note="owner"]').click()
  await dialog(page, 'registry-owner').getByRole('radio', { name: en('studio.registry.owner.role') }).check()
  await dialog(page, 'registry-owner').locator('[data-owner-role]').fill('finance-head')
  await dialog(page, 'registry-owner').locator('button[type="submit"]').click()
  await expect(page.locator('[data-found-none]')).toBeVisible()
  await openRegistry(page, org)
  await expect(rows(page).first()).toContainText('finance-head')
})

const CARD = {
  protocolVersion: '0.3.0', name: 'Freight agent', description: 'Says where a parcel is.', url: 'https://agents.partner.test/freight', version: '2.1.0', provider: { organization: 'Partner Freight', url: 'https://partner.test' },
  capabilities: {}, defaultInputModes: ['text'], defaultOutputModes: ['text'], skills: [{ id: 'where', name: 'Where is it?', description: 'Finds a parcel by its number.', tags: ['parcel'] }],
}
const field = (page: Page, name: string) => page.locator(`[data-outside-field="${name}"]`)
const words = (page: Page, name: string) => page.locator(`[data-release-words="outside-${name}"]`)

test('an agent of another platform: from its card and by hand, changed by two people at once, and taken off the list', async ({ page, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (400|409)/)
  await addMember(org, EDITOR, 'editor')
  await openRegistry(page, org)
  await page.locator('[data-add-outside]').click()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.registry.newOutside') })).toBeFocused()
  await page.locator('[data-outside-save]').click()
  await expect(field(page, 'name')).toBeFocused()
  await expect(page.getByText(en('studio.registry.outside.missing'))).toHaveCount(2)
  await expect(page.getByText(en('studio.registry.outside.doesMissing'))).toBeVisible()
  await expectAccessible(page)

  // Studio asks nobody in a private network
  await page.locator('[data-card-address]').fill('https://127.0.0.1/agent')
  await page.locator('[data-read-card]').click()
  await expect(page.locator('[data-outside-card] [data-registry-refused]')).toHaveText(en('studio.registry.card.notAllowed'))
  await page.locator('[data-card-address]').fill('')
  await field(page, 'platform').fill('Our freight partner')
  await page.locator('[data-card-by]').click()
  await page.locator('[data-card-text]').fill('{"no":"card"}')
  await page.locator('[data-read-card]').click()
  await expect(page.locator('[data-outside-card] [data-registry-refused]')).toHaveText(en('studio.registry.card.noCard'))
  await page.locator('[data-card-text]').fill(JSON.stringify(CARD))
  await page.locator('[data-read-card]').click()
  await expect(page.locator('[data-card-said]')).toContainText('Freight agent')
  await expect(field(page, 'name')).toHaveValue(CARD.name)
  await expect(words(page, 'purpose')).toHaveValue(CARD.description)
  // what the person typed stays
  await expect(field(page, 'platform')).toHaveValue('Our freight partner')

  await page.locator('[data-outside-does="looks"]').check()
  await words(page, 'sees').fill('Numbers of parcels. password: hunter2-Hunter2')
  await field(page, 'contractUntil').fill('2020-01-31')
  await page.locator('[data-outside-tags]').fill('external, EU only')
  // A reload in the middle
  await page.reload()
  await expect(words(page, 'sees')).toHaveValue(/hunter2/)
  await expect(page.locator('[data-outside-does="looks"]')).toBeChecked()
  await page.locator('[data-outside-save]').click()
  await expect(page.locator('[data-outside-form] [role="alert"]')).toBeVisible()
  await shot(page, 'secret')
  await words(page, 'sees').fill('Numbers of parcels, and towns.')
  // The answer is lost on its way: the second press makes no second agent
  let lost = 0
  await page.route('**/studio/registry/outside', async (route) => {
    if (route.request().method() !== 'POST' || lost > 0) return route.continue()
    lost += 1
    await route.fetch()
    return route.abort('connectionreset')
  })
  consoleGuard.allow(/ERR_CONNECTION_RESET/)
  await page.locator('[data-outside-save]').click()
  await expect(page.locator('[data-outside-form] [role="alert"], [data-studio-outside][data-ready] [data-outside-edit]').first()).toBeVisible({ timeout: 20_000 })
  if (await page.locator('[data-outside-form]').count()) await page.locator('[data-outside-save]').click()
  await expect(page.getByRole('heading', { level: 1, name: CARD.name })).toBeVisible()
  expect(await registryOf(page.request, org)).toHaveLength(1)
  await expect(part(page, 'outside').locator('[data-said="contract"]')).toContainText('2020')
  await expect(part(page, 'noted')).toContainText('EU only')
  await expectAccessible(page)
  await shot(page, 'outside')

  // Two people change it
  await page.locator('[data-outside-edit]').click()
  await words(page, 'purpose').fill('Says where a parcel is, and when it comes.')
  await as(EDITOR, async (editor) => {
    const [item] = await registryOf(editor, org)
    if (item?.kind !== 'outside') throw new Error('there is no such agent')
    const { id, ...outside } = item.outside
    await platformClient(editor).call('studio.registry.changeOutside', { params: { orgId: org.id, outsideId: id }, body: { ...outside, sees: 'Numbers of parcels alone.', revision: item.revision } })
  })
  await page.locator('[data-outside-save]').click()
  await expect(page.locator('[data-outside-newer="2"]')).toContainText('Numbers of parcels alone.')
  await expect(words(page, 'purpose')).toHaveValue('Says where a parcel is, and when it comes.')
  await words(page, 'sees').fill('Numbers of parcels alone.')
  await page.locator('[data-outside-save]').click()
  await expect(page.locator('[data-outside-edit]')).toBeVisible()
  await expect(part(page, 'outside')).toContainText('and when it comes.')
  await expect(part(page, 'outside')).toContainText('Numbers of parcels alone.')

  await makeProject(page.request, org, 'Orders', [agentFile('finder', 'Order finder')])
  await openRegistry(page, org, { kind: 'outside' })
  await expect(names(page)).toHaveText([CARD.name])
  await expect(rowOf(page, CARD.name)).toHaveAttribute('data-row-state', 'not_asked')
  await openRegistry(page, org, { search: 'towns' })
  await expect(page.locator('[data-found-none]')).toBeVisible()
  await openRegistry(page, org, { search: 'parcels freight' })
  await names(page).first().click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `an agent of another platform at ${width} px`)
    await page.locator('[data-outside-edit]').click()
    await expectNoSidewaysScroll(page, `its form at ${width} px`)
    await page.getByRole('button', { name: en('common.cancel') }).click()
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('[data-outside-delete]').click()
  await dialog(page, 'registry-outside-delete').getByRole('button', { name: en('studio.registry.outside.delete') }).click()
  await expect(page.locator('[data-studio-registry][data-ready]')).toBeVisible()
  await expect(names(page)).toHaveText(['Order finder'])
})

test('Back and Forward, a second tab, and a sign-in that ends while a form is filled in', async ({ page, org, browser }) => {
  await makeProject(page.request, org, 'Orders', ['reader', 'writer', 'clerk'].map((id) => agentFile(id, `The ${id}`, id === 'clerk' ? { mode: 'act', tools: ['action:book'] } : {})))
  await openRegistry(page, org)
  await expect(rows(page)).toHaveCount(3)
  await filterBy(page, 'does', 'acts')
  await expect(names(page)).toHaveText(['The clerk'])
  await names(page).first().click()
  await expect(page.locator('[data-studio-agent="clerk"][data-ready]')).toBeVisible()
  await page.goBack()
  await expect(names(page)).toHaveText(['The clerk'])
  await page.goForward()
  await expect(page.locator('[data-studio-agent="clerk"][data-ready]')).toBeVisible()
  await page.goBack()
  await page.locator('[data-registry-clear]').click()
  await expect(rows(page)).toHaveCount(3)

  // What is noted in one tab stands in the other one when the person comes back to it
  const tab = await page.context().newPage()
  await openRegistry(tab, org)
  await note(page.request, org, ['The reader'], { addTags: ['from the other tab'] })
  await tab.close()
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(rowOf(page, 'The reader')).toContainText('from the other tab', { timeout: 15_000 })

  const form = `/o/${org.slug}/studio/agents/outside/new`
  // A sign-in of its own, so that its end is not the end of the one that the other tests use
  const theirs = await (await browser.newContext()).newPage()
  await signInAs(theirs, org.owner.email, form, { fresh: true })
  await theirs.goto(form)
  await field(theirs, 'name').fill('Freight agent')
  await field(theirs, 'platform').fill('Partner Freight')
  await field(theirs, 'address').fill('https://partner.test/freight')
  await words(theirs, 'purpose').fill('Says where a parcel is.')
  await words(theirs, 'sees').fill('Numbers of parcels')
  await theirs.locator('[data-outside-does="looks"]').check()
  await theirs.context().clearCookies()
  await theirs.locator('[data-outside-form] button[type="submit"]').click()
  await expect(theirs).toHaveURL(/\/sign-in/)
  await signInAs(theirs, org.owner.email, form, { fresh: true })
  await theirs.goto(form)
  await expect(field(theirs, 'name')).toHaveValue('Freight agent')
  await expect(words(theirs, 'purpose')).toHaveValue('Says where a parcel is.')
  await expect(theirs.locator('[data-outside-does="looks"]')).toBeChecked()
  await theirs.context().close()
})
