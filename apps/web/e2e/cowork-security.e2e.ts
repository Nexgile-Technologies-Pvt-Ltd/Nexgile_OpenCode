/**
 * The page Security of Cowork (SCN-1, docs/cloud/security-findings.md) on the local stack, with repositories of the made-up Bitbucket and files of a made-up scanner:
 *
 * - The whole way: nothing yet, a file taken in, one entry for one weakness of two scanners, its lines, what a person says of it, the list as a file.
 * - A link shows the same; what is searched stands in the address; groups; many at once; the finding in its place on a phone.
 * - A Viewer sees and changes nothing. Somebody else was faster. An answer that is lost. A finding that is not there.
 * - The switch: off, and turned off while the page is open.
 * - 10,000 findings, the keyboard, axe in both themes, 390 and 320 px.
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { savedAt } from './support/downloads.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { seedPeople } from './support/budgets.ts'
import { connectRepositories, COOKIE, LENGTH, many, SCANNER, sarifOf, setFindings, SQL, takeIn } from './support/code-findings.ts'
import { expect, signedInRequestContext, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  await setFindings(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setFindings(page.request, org, false)
  await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.security.${key}`, values)
const pathOf = (org: TestOrg, rest = '') => `/o/${org.slug}/agents/security${rest}`
const ready = (page: Page) => expect(page.locator('[data-security-page][data-ready]')).toBeVisible()
const row = (page: Page, title: string) => page.locator('[data-finding]').filter({ hasText: title })
const rows = (page: Page) => page.locator('[data-finding]')
const detail = (page: Page) => page.locator('[data-finding-detail]')
const step = (page: Page, name: string) => page.locator(`[data-step="${name}"]`)
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).locator('[data-save]')
const said = (page: Page) => page.locator('[data-said]')
const number = (page: Page, name: string) => page.locator(`[data-number="${name}"] [data-count]`)
async function chooseRepository(page: Page, name: string): Promise<void> {
  const choice = dialog(page).locator('[data-take-repository]')
  await expect(choice.locator('option', { hasText: name })).toHaveCount(1)
  await choice.selectOption({ label: name })
}
const asFile = (name: string, content: object) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content)) })
const idOf = async (page: Page, org: TestOrg, title: string) => (await platformClient(page.request).call('security.findings.list', { params: { orgId: org.id }, query: { query: title, state: 'all' } })).items[0]!.id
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

test('from nothing to a weakness that two scanners found and somebody answered', async ({ page, org }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { workspace } = await connectRepositories(page.request, org, ['web', 'order-service'])
  await page.goto(`/o/${org.slug}/agents`)
  await page.locator('[data-open-security]').click()
  await ready(page)
  await expect(page).toHaveTitle(new RegExp(`^${en('web.titles.security')}`))
  await expect(page.locator('[data-findings-never]')).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'nothing-yet')

  // what is missing is named under its field
  await page.locator('[data-take-in]').click()
  await save(page).click()
  await expect(dialog(page)).toContainText(words('take.repositoryMissing'))
  await expect(dialog(page)).toContainText(words('take.fileMissing'))
  await chooseRepository(page, `${workspace}/order-service`)
  await dialog(page).locator('[data-take-file]').setInputFiles(asFile('found.sarif', sarifOf([SQL, COOKIE, LENGTH])))
  await inBothThemes(page)
  await shot(page, 'take-in')
  await save(page).click()
  await expect(dialog(page).locator('[data-taken="3"]')).toHaveText(words('take.done_other', { number: 3, sources: SCANNER }))
  await expect(dialog(page).locator('[data-close]')).toBeFocused()
  await dialog(page).locator('[data-close]').click()

  // the worst first, and the first one stands beside the list
  await expect(rows(page)).toHaveCount(3)
  await expect(rows(page).first()).toContainText(SQL.title)
  await expect(detail(page).getByRole('heading', { level: 2, name: SQL.title })).toBeVisible()
  await expect(detail(page).locator('[data-is-meant]')).toContainText(SQL.code!)
  await expect(detail(page).locator('[data-finding-why]')).toHaveText(SQL.why!)
  await expect(number(page, 'high')).toHaveText('1')
  await expect(number(page, 'open')).toHaveText('3')

  // the same weakness of another scanner is the same entry
  await page.locator('[data-take-in]').click()
  await chooseRepository(page, `${workspace}/order-service`)
  await dialog(page).locator('[data-take-file]').setInputFiles(asFile('other.sarif', sarifOf([SQL], 'Second Scanner')))
  await save(page).click()
  await expect(dialog(page)).toContainText(words('take.nothingNew'))
  await dialog(page).locator('[data-close]').click()
  await expect(rows(page)).toHaveCount(3)
  await expect(row(page, SQL.title)).toContainText('Second Scanner')
  await expect(detail(page)).toContainText('Second Scanner')
  await inBothThemes(page)
  await shot(page, 'list-and-finding')

  await step(page, 'confirmed').click()
  await expect(said(page)).toHaveText(words('say.done_one', { number: 1, state: words('state.confirmed') }))
  await expect(row(page, SQL.title)).toContainText(words('state.confirmed'))
  await step(page, 'take').click()
  await expect(detail(page).locator('[data-event="assignee"]')).toHaveCount(1)
  await expect(step(page, 'take')).toHaveCount(0)

  // why it is no problem has to be said
  await row(page, COOKIE.title).getByRole('link').click()
  await expect(page).toHaveURL(/\/agents\/security\/[0-9a-f-]{36}$/)
  await expect(detail(page).getByRole('heading', { level: 2, name: COOKIE.title })).toBeFocused()
  await step(page, 'not_a_problem').click()
  await save(page).click()
  await expect(dialog(page)).toContainText(words('say.whyMissing'))
  await dialog(page).locator('[data-reason]').fill('Only our own script reads it.')
  await inBothThemes(page)
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(detail(page).locator('[data-state-reason]')).toContainText('Only our own script reads it.')
  await expect(number(page, 'no-problem')).toHaveText('1')
  await expect(number(page, 'open')).toHaveText('2')
  await expect(row(page, COOKIE.title)).toContainText(words('state.not_a_problem'))

  // it stays quiet when it is found again
  await takeIn(page.request, org, (await platformClient(page.request).call('security.findings.get', { params: { orgId: org.id, findingId: await idOf(page, org, COOKIE.title) } })).repository.id, sarifOf([COOKIE]))
  await open(page, org)
  await expect(rows(page)).toHaveCount(2)
  await expect(row(page, COOKIE.title)).toHaveCount(0)

  // the severity is a person's from now on
  await step(page, 'severity').click()
  await dialog(page).locator('[data-severity-choice]').selectOption('critical')
  await save(page).click()
  await expect(said(page)).toHaveText(words('say.severity.done', { severity: words('severity.critical') }))
  await expect(row(page, SQL.title)).toContainText(words('severity.critical'))
  await step(page, 'accepted').click()
  await dialog(page).locator('[data-until]').fill('2020-01-01')
  await dialog(page).locator('[data-reason]').fill('The service ends in spring.')
  await save(page).click()
  await expect(dialog(page)).toContainText(words('say.accepted.wrongDay'))
  await shot(page, 'accept')
  const day = new Date(Date.now() + 40 * 86_400_000)
  await dialog(page).locator('[data-until]').fill([day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-'))
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await step(page, 'new').click()
  await expect(said(page)).toHaveText(words('say.done_one', { number: 1, state: words('state.new') }))
  await expect(detail(page).locator('[data-finding-part="history"] li')).toHaveCount(5)
  await detail(page).locator('[data-show-all="events"]').click()
  await expect(detail(page).locator('[data-event="opened"]')).toBeVisible()
})

test('what is searched stands in the address, for the list, its groups and its files', async ({ page, org }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids, workspace } = await connectRepositories(page.request, org, ['web', 'order-service'])
  await takeIn(page.request, org, ids[0]!, sarifOf([SQL, COOKIE]))
  await takeIn(page.request, org, ids[1]!, sarifOf([SQL, { ...SQL, path: 'src/bills.ts', line: 9, code: 'db.query(words)' }, LENGTH]))
  await open(page, org)
  await expect(rows(page)).toHaveCount(5)
  await page.locator('[data-chip="high"]').click()
  await expect(rows(page)).toHaveCount(3)
  await expect(page).toHaveURL(/severity=high/)
  await page.locator('[data-find]').fill('bills')
  await expect(rows(page)).toHaveCount(1)
  await page.reload()
  await ready(page)
  await expect(page.locator('[data-find]')).toHaveValue('bills')
  await expect(rows(page)).toHaveCount(1)
  await page.locator('[data-find]').fill('nothing has these words')
  await expect(page.locator('[data-nothing-found]')).toBeVisible()
  await expect(detail(page)).toHaveCount(0)
  await page.locator('[data-nothing-found]').getByRole('link').click()
  await expect(rows(page)).toHaveCount(5)
  await expect(page.locator('[data-find]')).toHaveValue('')

  // the same weakness in several places, and from there to its list
  await page.locator('[data-more-filters]').click()
  await page.locator('[data-filter="by"]').selectOption('alike')
  // not the groups that are repaired together, further down on the page
  const groups = page.locator('[data-finding-groups] [data-group]')
  const alike = groups.first()
  await expect(alike).toContainText(words('groups.found_other', { number: 3 }))
  await expect(alike).toContainText(words('groups.repositories_other', { number: 2 }))
  await inBothThemes(page)
  await shot(page, 'groups')
  await alike.getByRole('link').click()
  await expect(rows(page)).toHaveCount(3)
  await expect(page.locator('[data-only-group]')).toBeVisible()
  await page.goBack()
  await expect(groups.first()).toBeVisible()
  await page.locator('[data-filter="by"]').selectOption('repository')
  await expect(groups).toHaveCount(2)
  await groups.filter({ hasText: `${workspace}/web` }).getByRole('link').click()
  await expect(rows(page)).toHaveCount(2)

  // the file has what the list shows
  await page.locator('[data-write-out]').click()
  await inBothThemes(page)
  const [csv] = await Promise.all([page.waitForEvent('download'), save(page).click()])
  const table = await readFile(await savedAt(csv), 'utf8')
  expect(table.trim().split('\r\n')).toHaveLength(3)
  expect(table).toContain(COOKIE.title)
  await page.locator('[data-write-out]').click()
  await dialog(page).locator('input[value="sarif"]').check()
  const [sarif] = await Promise.all([page.waitForEvent('download'), save(page).click()])
  expect(JSON.parse(await readFile(await savedAt(sarif), 'utf8')).runs.flatMap(({ results }: { results: object[] }) => results)).toHaveLength(2)
})

test('many at once, with the keyboard alone', async ({ page, org }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids } = await connectRepositories(page.request, org, ['web'])
  await takeIn(page.request, org, ids[0]!, sarifOf(many(12)))
  await open(page, org)
  await expect(rows(page)).toHaveCount(12)
  const names = () => rows(page).evaluateAll((all) => all.map((one) => one.querySelector('a')!.textContent))
  const [first, second] = await names()
  await rows(page).first().getByRole('link').focus()
  await page.keyboard.press('ArrowDown')
  await expect(row(page, second!).getByRole('link')).toBeFocused()
  await page.keyboard.press('End')
  await expect(rows(page).last().getByRole('link')).toBeFocused()
  await page.keyboard.press('Home')
  await expect(row(page, first!).getByRole('link')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.locator('[data-chosen="1"]')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Shift+Space')
  await expect(page.locator('[data-chosen="3"]')).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'many-chosen')
  await page.locator('[data-chosen-step="not_a_problem"]').focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText(words('say.noProblem.title_other', { number: 3 }))
  await dialog(page).locator('[data-reason]').fill('Only in the tests.')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(save(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText(words('say.done_other', { number: 3, state: words('state.not_a_problem') }))
  await expect(page.locator('[data-chosen]')).toHaveCount(0)
  await expect(number(page, 'no-problem')).toHaveText('3')
  await expect(number(page, 'open')).toHaveText('9')
})

test('a finding takes the place of the list on a phone', async ({ page, org }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { ids } = await connectRepositories(page.request, org, ['web'])
  await takeIn(page.request, org, ids[0]!, sarifOf([
    SQL, { ...COOKIE, title: `A${'very'.repeat(60)}long word`, path: `src/${'deep/'.repeat(40)}file.ts` }, { ...LENGTH, title: '<b>not</b> bold \u202Eback\u202C' }, ...many(30),
  ]))
  await open(page, org)
  await expect(detail(page)).toHaveCount(0)
  await expectNoSidewaysScroll(page, 'the list')
  await inBothThemes(page)
  await shot(page, 'list-390')
  // only what is near the window is drawn
  await expect(row(page, SQL.title)).toHaveCount(0)
  await page.locator('[data-find]').fill('put together')
  await expect(rows(page)).toHaveCount(1)
  await row(page, SQL.title).getByRole('link').click()
  await expect(detail(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(rows(page)).toHaveCount(0)
  await expectNoSidewaysScroll(page, 'the finding')
  await inBothThemes(page)
  await shot(page, 'finding-390')
  await page.locator('[data-back-to-list]').click()
  await expect(row(page, SQL.title)).toBeVisible()
  await page.setViewportSize({ width: 320, height: 640 })
  await expectNoSidewaysScroll(page, 'the list at 320 px')
  await page.locator('[data-find]').fill('bold')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText('<b>not</b> bold')
  await rows(page).first().getByRole('link').click()
  await expect(detail(page)).toBeVisible()
  await expectNoSidewaysScroll(page, 'the finding at 320 px')
  for (const name of ['not_a_problem', 'accepted', 'severity', 'assignee']) {
    await step(page, name).click()
    await expect(dialog(page)).toBeVisible()
    await expectNoSidewaysScroll(page, `the dialog ${name} at 320 px`)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(step(page, name)).toBeFocused()
  }
})

test('a Viewer sees the findings and changes none, and another organisation finds none', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids } = await connectRepositories(page.request, org, ['web'])
  await takeIn(page.request, org, ids[0]!, sarifOf([SQL]))
  const id = await idOf(page, org, SQL.title)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await open(page, org, `/${id}`)
  await expect(detail(page).getByRole('heading', { level: 2, name: SQL.title })).toBeVisible()
  for (const name of ['[data-take-in]', '[data-finding-settings]', '[data-finding-steps]', '[data-step]', '[data-finding] input']) await expect(page.locator(name)).toHaveCount(0)
  await expect(page.locator('[data-write-out]')).toBeVisible()
  await inBothThemes(page)

  await open(page, org, '/01890000-0000-7000-8000-000000000000')
  await expect(page.locator('[data-finding-gone]')).toBeVisible()
  const stranger = await signedInRequestContext('owner@globex.test')
  expect((await stranger.request.get(`/api/v1/orgs/${org.id}/security/findings`)).status()).toBe(404)
  await stranger.request.dispose()
})

test('somebody else was faster, an answer is lost, and the service is away', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (?:409|503)|ERR_FAILED|Failed to load/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids } = await connectRepositories(page.request, org, ['web'])
  await takeIn(page.request, org, ids[0]!, sarifOf([SQL]))
  await open(page, org)
  await expect(detail(page)).toBeVisible()
  const client = platformClient(page.request)
  const id = await idOf(page, org, SQL.title)
  const { version } = await client.call('security.findings.get', { params: { orgId: org.id, findingId: id } })
  await client.call('security.findings.state', { params: { orgId: org.id }, body: { state: 'not_a_problem', reason: 'It is a test.', findings: [{ id, version }] } })
  await step(page, 'confirmed').click()
  await expect(page.locator('[data-refused]')).toHaveText(words('problem.changed'))
  await expect(detail(page).locator('[data-state-reason]')).toContainText('It is a test.')
  await step(page, 'new').click()
  await expect(page.locator('[data-refused]')).toHaveCount(0)

  // what was typed stays when the answer does not come
  await step(page, 'not_a_problem').click()
  await dialog(page).locator('[data-reason]').fill('Behind our own door.')
  await page.route('**/security/findings/state', (route) => route.abort())
  await save(page).click()
  await expect(dialog(page).locator('[data-refused]')).toBeVisible()
  await expect(dialog(page).locator('[data-reason]')).toHaveValue('Behind our own door.')
  await page.unroute('**/security/findings/state')
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(detail(page).locator('[data-state-reason]')).toContainText('Behind our own door.')

  // two presses, one right after the other, while the finding is only read again after some time
  await step(page, 'new').click()
  await expect(step(page, 'confirmed')).toBeVisible()
  await page.route(`**/security/findings/${id}`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await route.continue().catch(() => {})
  })
  await step(page, 'confirmed').click()
  await expect(step(page, 'confirmed')).toHaveCount(0)
  await step(page, 'take').click()
  await expect(said(page)).toHaveText(words('say.assignee.done'))
  await expect(page.locator('[data-refused]')).toHaveCount(0)
  await page.unroute(`**/security/findings/${id}`)

  // the people do not come: the window says so, and can be closed
  await page.route('**/api/v1/orgs/*/members?**', (route) => route.abort())
  await step(page, 'assignee').click()
  await expect(dialog(page).locator('[data-specs-problem]')).toBeVisible()
  await expect(dialog(page).getByRole('combobox')).toBeDisabled()
  await page.unroute('**/api/v1/orgs/*/members?**')
  await dialog(page).locator('[data-people-again]').click()
  await expect(dialog(page).getByRole('combobox')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)

  await page.route('**/api/v1/**/security/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'away', requestId: 'made-up' } }) }))
  await page.reload()
  await expect(page.locator('[data-not-read]').first()).toBeVisible()
  await inBothThemes(page)
  await page.unroute('**/api/v1/**/security/**')
  await page.locator('[data-not-read]').first().getByRole('button').click()
  await expect(page.locator('[data-finding-numbers]')).toBeVisible()
})

test('who decides: the settings, and an Editor who may not accept', async ({ page, org, addMember, signInAs }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids } = await connectRepositories(page.request, org, ['web'])
  await takeIn(page.request, org, ids[0]!, sarifOf([SQL]))
  await open(page, org)
  await page.locator('[data-finding-settings]').click()
  await inBothThemes(page)
  await shot(page, 'settings')
  await dialog(page).locator('[data-accept-needs-admin]').check()
  await save(page).click()
  await expect(said(page)).toHaveText(words('settings.saved'))
  await expect(step(page, 'accepted')).toBeVisible()
  const editor = await addMember(org, 'editor@acme.test', 'editor')
  // one of 500 is found by a part of the name or of the address; words that are nobody take it from no one
  await seedPeople(org, 500)
  await step(page, 'assignee').click()
  const person = dialog(page).getByRole('combobox')
  await expect(person).toBeFocused()
  await person.fill('editor@ac')
  await expect(dialog(page).getByRole('option')).toHaveCount(1)
  await save(page).click()
  await expect(dialog(page)).toContainText(words('say.assignee.choose'))
  await expect(person).toBeFocused()
  await person.press('ArrowDown')
  await inBothThemes(page)
  await shot(page, 'assignee')
  await person.press('Enter')
  await expect(person).toHaveValue('Eddie Editor')
  await save(page).click()
  await expect(detail(page).locator(`[data-assignee="${editor}"]`)).toBeVisible()
  await step(page, 'assignee').click()
  await expect(person).toHaveValue('Eddie Editor')
  await person.fill('')
  await person.press('Enter')
  await expect(detail(page).locator('[data-assignee=""]')).toBeVisible()
  // typed and chosen before the people have been read
  let letThemCome = () => {}
  const held = new Promise<void>((resolve) => { letThemCome = resolve })
  await page.route('**/api/v1/orgs/*/members?**', async (route) => { await held; await route.continue() })
  await step(page, 'assignee').click()
  await person.pressSequentially('eddie')
  await person.press('Enter')
  await expect(person).toHaveValue('eddie')
  letThemCome()
  await expect(person).toHaveValue('Eddie Editor')
  await page.unroute('**/api/v1/orgs/*/members?**')
  await save(page).click()
  await expect(detail(page).locator(`[data-assignee="${editor}"]`)).toBeVisible()
  await signInAs(page, 'editor@acme.test', '/unsubscribe')
  await open(page, org, '?who=me')
  await expect(row(page, SQL.title)).toBeVisible()
  await expect(step(page, 'not_a_problem')).toBeVisible()
  await expect(step(page, 'accepted')).toHaveCount(0)
  await expect(page.locator('[data-finding-settings]')).toHaveCount(0)
})

test('@speed 10,000 findings stay quick', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids } = await connectRepositories(page.request, org, ['web'])
  for (let part = 0; part < 2; part++) await takeIn(page.request, org, ids[0]!, sarifOf(many(10_000).slice(part * 5000, (part + 1) * 5000)))
  const begun = Date.now()
  await open(page, org)
  await expect(detail(page)).toBeVisible()
  const took = Date.now() - begun
  if (await budgetCounts(page)) expect(took).toBeLessThan(5_000)
  await expect(page.locator('[data-found="10000"]')).toBeVisible()
  // only what can be seen is drawn
  expect(await rows(page).count()).toBeLessThan(80)
  const list = page.locator('[data-finding-list]')
  for (let press = 0; press < 12; press++) await list.evaluate((box) => { const scroller = box.closest('.overflow-y-auto') ?? box; scroller.scrollTop = scroller.scrollHeight })
  expect(await rows(page).count()).toBeLessThan(80)
  await page.locator('[data-find]').fill('file-9875.ts')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText('file-9875.ts')
})

test('@speed 1,000 findings are there within a second of the press on Security', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids } = await connectRepositories(page.request, org, ['web'])
  await takeIn(page.request, org, ids[0]!, sarifOf(many(1000)))
  await page.goto(`/o/${org.slug}/agents`)
  const times: number[] = []
  for (let n = 0; n <= 20; n++) {
    await expect(page.locator('[data-open-security]')).toBeVisible()
    const begun = Date.now()
    await page.locator('[data-open-security]').click()
    await expect(page.locator('[data-found="1000"]')).toBeVisible()
    await expect(detail(page)).toBeVisible()
    // the first one loads the program of the page, which the development server puts together at that moment
    if (n > 0) times.push(Date.now() - begun)
    await page.goBack()
  }
  const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!
  console.log(`[security] 1,000 findings, from the press to the list and the first finding: p50 ${times[9]} ms, p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1000)
})

test('with the switch off there is no page and no link, also when it is turned off while the page is open', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids } = await connectRepositories(page.request, org, ['web'])
  await takeIn(page.request, org, ids[0]!, sarifOf([SQL]))
  await open(page, org)
  await expect(detail(page)).toBeVisible()
  await setFindings(page.request, org, false)
  await page.locator('[data-find]').fill('SQL')
  await expect(page.locator('[data-security-page]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/agents`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-open-security]')).toHaveCount(0)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-security-page]')).toHaveCount(0)
  // what was found is there again with the switch
  await setFindings(page.request, org, true)
  await open(page, org)
  await expect(rows(page)).toHaveCount(1)
})
