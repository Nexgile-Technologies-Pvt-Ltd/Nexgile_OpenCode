/**
 * The page Searches of Cowork (SCN-2, docs/cloud/code-searches.md) on the local stack:
 *
 * - The whole way, with a real workspace container, the fake GitHub and scripted agents: what it will cost, the steps while they work, a stop and going on,
 *   what holds on the page Security and what was disproved nowhere. After a commit only what changed is read: one is repaired, one is new. The agents try to
 *   write and to call an address, and the container reaches nothing but the model and the Git host.
 * - Without a container: the settings with what a search should know, somebody else who was faster, a branch that is not there, an answer that is lost, who may do
 *   what, the keyboard, a phone, both themes, and the switch.
 */
import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { connectRepositories } from './support/code-findings.ts'
import { ORDER_ID, ORDERS, ORDERS_CLOSED, PEOPLE, PEOPLE_ORDER, PICTURE_NAME, PICTURE_OPEN, PICTURES, searchAgents, SEARCH_FLAG, searchOf, setSearches, SHOP, TURN } from './support/code-searches.ts'
import { expect, signedInRequestContext, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { gate } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, deleteWorkspaces, shareModels } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

// the check of public code has its place on the same page, so the link to it would stay
test.use({ partsOff: ['cloud.public_code_check'] })

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  await setSearches(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setSearches(page.request, org, false)
  await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.searches.${key}`, values)
const pathOf = (org: TestOrg, rest = '') => `/o/${org.slug}/agents/searches${rest}`
const ready = (page: Page) => expect(page.locator('[data-searches-page][data-ready]')).toBeVisible()
const card = (page: Page) => page.locator('[data-search]')
const stage = (page: Page, name: string) => page.locator(`[data-stage="${name}"]`)
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).locator('[data-save]')
const kind = (page: Page) => page.locator('[data-kind="weaknesses"]')
const findingsOf = async (page: Page, org: TestOrg) => (await platformClient(page.request).call('security.findings.list', { params: { orgId: org.id }, query: { state: 'all' } })).items
async function open(page: Page, org: TestOrg, rest = ''): Promise<void> {
  await page.goto(pathOf(org, rest))
  await ready(page)
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
/** What a program in the container of the search gets from an address: its status, or the words of why not. */
function reachedFrom(workspaceId: string, address: string): string {
  const [runner] = execFileSync('docker', ['ps', '--filter', `label=nexgile.workspace=${workspaceId}`, '--filter', 'name=nexgile-runner', '--format', '{{.Names}}'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  if (!runner) throw new Error(`no container runs for the workspace ${workspaceId}`)
  return execFileSync('docker', ['exec', runner, 'sh', '-c', `curl -sS -o /dev/null -w '%{http_code}' -m 10 '${address}' 2>&1 || true`], { encoding: 'utf8' }).trim()
}

const MODEL = { inputPrice: 0.5, cachedInputPrice: 0.05, outputPrice: 1.5 }

test('@slow a repository is searched, stopped, searched to its end, and once more after a commit', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  await page.setViewportSize({ width: 1440, height: 900 })
  const mayFollow = gate()
  const agents = searchAgents({ files: { ...SHOP }, known: [ORDER_ID, PEOPLE_ORDER], before: (step, usual) => (step === 'follow' ? { ...usual, holdUntil: mayFollow.promise } : undefined) })
  const model = await scriptedModel(agents.respond, { reply: 'Ready.' })
  await shareModels(org, model, { [model.model]: MODEL }, model.model)
  const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await fakeGithub.pushCommit(repository!.fullName, SHOP, 'A small shop', { replace: true })

  // from Cowork to the page, which knows the only repository
  await page.goto(`/o/${org.slug}/agents`)
  await page.locator('[data-open-searches]').click()
  await ready(page)
  await expect(page).toHaveTitle(new RegExp(`^${en('web.titles.searches')}`))
  await expect(page.locator('[data-no-search]')).toBeVisible()
  await inBothThemes(page)
  await page.locator('[data-start-first]').click()
  await expect(dialog(page).locator('[data-estimate]')).toContainText(words('estimate.files_other', { number: 3 }))
  await expectNoSeriousViolations(page)
  await shot(page, 'search-start')
  // twice at the same moment is one search
  await save(page).dblclick()
  await expect(dialog(page)).toHaveCount(0)
  const searchId = (await card(page).getAttribute('data-search'))!
  await expect(card(page)).toHaveAttribute('data-search-status', 'running', { timeout: 120_000 })
  await expect(stage(page, 'follow')).toHaveAttribute('data-state', 'works', { timeout: 60_000 })
  await expect(stage(page, 'understand')).toHaveAttribute('data-state', 'done')
  await expect(stage(page, 'disprove')).toHaveAttribute('data-state', 'waits')
  await inBothThemes(page)
  await shot(page, 'search-works')
  expect((await platformClient(page.request).call('codeSearches.list', { params: { orgId: org.id }, query: {} })).items).toHaveLength(1)

  // its machine: of nobody, and it reaches the model and the Git host alone
  const { items: workspaces } = await platformClient(page.request).call('workspaces.list', { params: { orgId: org.id }, query: { limit: 100 } })
  expect(workspaces.filter(({ name }) => name.startsWith('Search'))).toEqual([])
  const machine = execFileSync('docker', ['ps', '--filter', `label=nexgile.org=${org.id}`, '--filter', 'name=nexgile-runner', '--format', '{{.Label "nexgile.workspace"}}'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  expect(machine).toHaveLength(1)
  for (const address of ['https://registry.npmjs.org/', 'https://example.com/']) expect(reachedFrom(machine[0]!, address), address).not.toMatch(/^[1-5]\d\d$/)

  // a stop keeps what was read, and says so after a reload too
  await page.locator('[data-stop-search]').click()
  await expect(card(page)).toHaveAttribute('data-search-status', /stopp(?:ing|ed)/)
  mayFollow.open()
  await expect(card(page)).toHaveAttribute('data-search-status', 'stopped', { timeout: 60_000 })
  await page.reload()
  await ready(page)
  await expect(page.locator('[data-reason="person_stopped"]')).toHaveText(words('reason.personStopped'))
  await expect(await findingsOf(page, org)).toEqual([])
  await shot(page, 'search-stopped')
  await page.locator('[data-continue-search]').click()
  await save(page).click()
  await expect(card(page)).toHaveAttribute('data-search-status', 'completed', { timeout: 120_000 })
  await expect(card(page)).toHaveAttribute('data-search', searchId)
  await expect(page.locator('[data-search-result="1"]')).toContainText(words('result.holds_one', { number: 1 }))
  await expect(page.locator('[data-search-result]')).toContainText(words('result.disproved_one', { number: 1 }))
  await inBothThemes(page)
  await shot(page, 'search-done')
  // one part needs nobody to say what matters most; no question was asked twice, and none of them could write or call an address
  expect(agents.asked.map(({ step }) => step)).toEqual(['follow', 'disprove'])
  expect(agents.results.join('\n')).toContain("wanted = req.params.id")
  expect(agents.results.join('\n')).not.toMatch(/Example Domain/)
  expect(agents.results.filter((said) => /blocked|not in the read-only allowlist/.test(said))).toHaveLength(4)
  const done = await searchOf(page.request, org, searchId)
  expect(done).toMatchObject({ notRead: 0, counts: { files: 3, holds: 1, added: 1, disproved: 1, unchecked: 0 } })
  // two agents with four answers each, at the price that the organisation entered
  expect(done.costUsd).toBeCloseTo((8 * (TURN.prompt_tokens * MODEL.inputPrice + TURN.completion_tokens * MODEL.outputPrice)) / 1_000_000, 3)

  // what holds stands on Security, with the way line by line; what was disproved stands nowhere
  await page.locator('[data-look-at-findings]').click()
  await expect(page.locator('[data-security-page][data-ready]')).toBeVisible()
  await expect(page.locator('[data-finding]')).toHaveCount(1)
  const detail = page.locator('[data-finding-detail]')
  await expect(detail.getByRole('heading', { level: 2, name: ORDER_ID.title })).toBeVisible()
  await expect(detail).toContainText(`${ORDERS}:5`)
  await expect(detail).toContainText(`${ORDERS}:6`)
  await shot(page, 'search-finding')

  // a commit closes the one and opens another: only that is read
  Object.assign(agents.script.files, { [ORDERS]: ORDERS_CLOSED, [PICTURES]: PICTURE_OPEN })
  agents.script.known.push(PICTURE_NAME)
  await fakeGithub.pushCommit(repository!.fullName, { [ORDERS]: ORDERS_CLOSED, [PICTURES]: PICTURE_OPEN }, 'Bind the number, show pictures')
  await page.locator('[data-scan-now]').click()
  await ready(page)
  await expect(dialog(page).locator('input[value="changed"]')).toBeChecked()
  await expect(dialog(page).locator('[data-estimate]')).toContainText(words('estimate.files_other', { number: 2 }))
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(card(page)).not.toHaveAttribute('data-search', searchId)
  await expect(card(page)).toHaveAttribute('data-search-status', 'completed', { timeout: 120_000 })
  await expect(page.locator('[data-search-result]')).toContainText(words('result.gone_one', { number: 1 }))
  expect(agents.asked.slice(2).map(({ prompt }) => prompt).join('\n')).not.toContain(`\n${PEOPLE} (`)
  expect(Object.fromEntries((await findingsOf(page, org)).map(({ title, state }) => [title, state]))).toEqual({ [ORDER_ID.title]: 'repaired', [PICTURE_NAME.title]: 'new' })
  await expect(page.locator('[data-search-row]')).toHaveCount(2)
  await shot(page, 'search-changed')
})

test('what is planned and what a search should know, and somebody else who was faster', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids: [web] } = await connectRepositories(page.request, org, ['web', 'order-service'])
  await open(page, org, `?repository=${web}`)
  await expect(page.locator('[data-not-ready="no_ai_connection"]')).toBeVisible()
  await expect(page.locator('[data-start-first]')).toBeDisabled()
  await expect(kind(page)).toContainText(words('planned.never'))
  await kind(page).getByRole('switch').click()
  await expect(kind(page)).toContainText(words('planned.night'))
  await expect(kind(page)).toContainText(words('planned.month'))
  await page.reload()
  await ready(page)
  await expect(kind(page)).toContainText(words('planned.night'))

  await kind(page).locator('[data-search-settings]').click()
  await inBothThemes(page)
  const notes = dialog(page).locator('[data-notes]')
  await notes.fill('Only the pages under /shop can be reached.')
  // an Admin saves meanwhile
  await addMember(org, 'admin@acme.test', 'admin')
  const other = await signedInRequestContext('admin@acme.test')
  const client = platformClient(other.request)
  const where = { orgId: org.id, repositoryId: web! }
  const { searches: [now] } = await client.call('codeSearches.of', { params: where })
  const { changedAt: _changedAt, nextAt: _nextAt, ...settings } = now!.settings
  await client.call('codeSearches.settings', { params: { ...where, search: 'weaknesses' }, body: { ...settings, notes: 'The import is trusted.' } })
  await other.request.dispose()
  await save(page).click()
  await expect(dialog(page).getByText(words('refused.changed'))).toBeVisible()
  await expect(dialog(page)).toContainText('The import is trusted.')
  await expect(notes).toHaveValue('Only the pages under /shop can be reached.')
  await shot(page, 'search-settings')
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await platformClient(page.request).call('codeSearches.of', { params: where })).searches[0]!.settings).toMatchObject({ notes: 'Only the pages under /shop can be reached.', atNight: true, eachMonth: true })
})

test('a branch that is not there, an amount that is wrong, an answer that is lost, and a service that is away', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
  consoleGuard.allow(/status of (?:400|404|422|503)|ERR_FAILED|Failed to load/)
  await page.setViewportSize({ width: 1280, height: 800 })
  await shareModels(org, fakeModel, { [fakeModel.model]: MODEL }, fakeModel.model)
  const web = (await fakeGithub.installApp(org, { repositories: ['hello-world'] })).repositories[0]!.id
  await open(page, org, `?repository=${web}&start=weaknesses`)
  await expect(dialog(page)).toBeVisible()
  await expect(page).not.toHaveURL(/start=/)
  await expect(dialog(page).locator('[data-estimate]')).toBeVisible()
  await dialog(page).locator('[data-start-branch]').fill('no-such-branch')
  await expect(dialog(page).getByText(words('refused.branch'))).toBeVisible()
  await dialog(page).locator('[data-start-branch]').fill('')
  await expect(dialog(page).locator('[data-estimate]')).toBeVisible()
  const money = dialog(page).locator('[data-money]')
  for (const wrong of ['0', '1000.5', 'a lot', '']) {
    await money.fill(wrong)
    await save(page).click()
    await expect(dialog(page).getByText(words('limit.wrong', { min: '0.50', max: '1,000' }))).toBeVisible()
  }
  await money.fill('3')
  await page.route('**/code-searches', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await save(page).click()
  await expect(dialog(page).locator('[data-refused]')).toBeVisible()
  await expect(money).toHaveValue('3')
  await page.unroute('**/code-searches')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)

  // the page itself, while the service is away and when it is back
  await page.route('**/code-searches/repositories/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"away"}}' }))
  await page.goto(pathOf(org, `?repository=${web}`))
  const again = page.getByRole('button', { name: en('cloud.common.tryAgain') }).first()
  await expect(again).toBeVisible()
  await page.unroute('**/code-searches/repositories/**')
  await again.click()
  await expect(page.locator('[data-no-search]')).toBeVisible()

  // a search that is not there, and one of another repository of nobody
  await page.goto(pathOf(org, '/0190f0f0-0000-7000-8000-000000000000'))
  await expect(page.locator('[data-search-gone]')).toBeVisible()
})

test('who may start, who may plan, and who only reads', async ({ page, org, addMember, signInAs, fakeModel, consoleGuard }) => {
  consoleGuard.allow(/status of 40[34]/)
  await page.setViewportSize({ width: 1440, height: 900 })
  await shareModels(org, fakeModel, { [fakeModel.model]: MODEL }, fakeModel.model)
  const { ids: [web] } = await connectRepositories(page.request, org, ['web'])
  for (const role of ['editor', 'viewer'] as const) await addMember(org, `${role}@acme.test`, role)
  await signInAs(page, 'editor@acme.test', pathOf(org, `?repository=${web}`))
  await ready(page)
  await expect(page.locator('[data-start-first]')).toBeEnabled()
  await expect(page.locator('[data-search-settings]')).toHaveCount(0)
  await expect(kind(page).getByRole('switch')).toBeDisabled()
  await signInAs(page, 'viewer@acme.test', pathOf(org, `?repository=${web}`))
  await ready(page)
  await expect(page.locator('[data-no-search]')).toContainText(words('none.aboutViewer'))
  await expect(page.locator('[data-start-first], [data-start], [data-search-settings]')).toHaveCount(0)
  await expect(kind(page).getByRole('switch')).toBeDisabled()
  await expectNoSeriousViolations(page)
  const refused = await page.request.post(`/api/v1/orgs/${org.id}/code-searches`, { data: { repositoryId: web, search: 'weaknesses', scope: 'all', limitUsd: 5 } })
  expect(refused.status()).toBe(403)
})

test('on a phone and with the keyboard alone', async ({ page, org, fakeModel }) => {
  await shareModels(org, fakeModel, { [fakeModel.model]: MODEL }, fakeModel.model)
  const { ids: [web] } = await connectRepositories(page.request, org, ['web'])
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, org, `?repository=${web}`)
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `the searches at ${width} px`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSeriousViolations(page)
  await shot(page, 'search-phone')
  await kind(page).locator('[data-search-settings]').focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await expectNoSidewaysScroll(page, 'the settings of a search at 390 px')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(kind(page).locator('[data-search-settings]')).toBeFocused()
  await page.locator('[data-start-first]').focus()
  await page.keyboard.press('Space')
  await expect(dialog(page)).toBeVisible()
  await shot(page, 'search-phone-start')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-start-first]')).toBeFocused()
})

test('with the switch off there is no page, no link and no Scan now, also when it is turned off while the page is open', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids: [web] } = await connectRepositories(page.request, org, ['web'])
  await open(page, org, `?repository=${web}`)
  await setFlag(SEARCH_FLAG, '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(page.request).call('flags.org', { params: { orgId: org.id } })).flags[SEARCH_FLAG], { timeout: 30_000 }).toBe(false)
  await kind(page).getByRole('switch').click()
  await expect(page.locator('[data-searches-page]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/agents`)
  await expect(page.locator('[data-open-security]')).toBeVisible()
  await expect(page.locator('[data-open-searches]')).toHaveCount(0)
  await page.locator('[data-open-security]').click()
  await expect(page.locator('[data-security-page][data-ready]')).toBeVisible()
  await expect(page.locator('[data-scan-now], [data-scan-first]')).toHaveCount(0)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-searches-page]')).toHaveCount(0)
})
