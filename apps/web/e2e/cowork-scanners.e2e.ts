/**
 * Other scanners and the repair in groups (SCN-3, docs/cloud/other-scanners.md) on the local stack, with the made-up SonarQube and Snyk of the stack:
 *
 * - A scanner is connected by hand: a wrong key is said at its field, what was typed stays, and its entries stand in the list with their number and link.
 * - States go both ways; a scanner that is away leaves the list as it is; what it does not take is said at the finding.
 * - A project without a repository is placed by hand.
 * - Groups: what is offered, chosen by severity and number, started once, no more at once than the settings say, and stopped.
 * - Who gets no button, and what is there while the switch is off.
 *
 * `cowork-scanners-repair.e2e.ts` has the whole way to the merge with a real workspace container.
 */
import type { Locator, Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { connectRepositories, COOKIE, many, sarifOf, setFindings, SQL, takeIn } from './support/code-findings.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { connectSnyk, connectSonar, HOTSPOT, LODASH, MINIMIST, NO_FIX, order, readAgain, SONAR, snykFor, sonarFor, there, XSS } from './support/scanners.ts'
import { runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { deleteWorkspaces } from './support/workspace.ts'
import { expectFocusInSight, expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAGS = ['cloud.start_outside', 'cloud.bitbucket'] as const
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  for (const flag of FLAGS) await setFlag(flag, '--allow-org', org.slug)
  await setFindings(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setFindings(page.request, org, false)
  for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.security.${key}`, values)
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).locator('[data-save]')
const said = (page: Page) => page.locator('[data-said]')
const detail = (page: Page) => page.locator('[data-finding-detail]')
const field = (page: Page, name: string) => dialog(page).locator(`[data-scanner-field="${name}"]`)
const groups = (page: Page) => page.locator('[data-repair-groups]')
async function open(page: Page, org: TestOrg, rest = ''): Promise<void> {
  await page.goto(`/o/${org.slug}/agents/security${rest}`)
  await expect(page.locator(rest.startsWith('/scanners') ? '[data-scanners-page][data-ready]' : '[data-security-page][data-ready]')).toBeVisible()
}
async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
}
async function inBothThemes(page: Page, name: string): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `${name}-${colorScheme}`)
  }
}
const findings = async (page: Page, org: TestOrg, query: object = { state: 'all' }) => (await platformClient(page.request).call('security.findings.list', { params: { orgId: org.id }, query: { limit: 100, ...query } })).items
const at = (workspace: string, name: string) => `https://bitbucket.org/${workspace}/${name}`

test('a scanner is connected by hand, and its entries stand in the list with number, link and state', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 400/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const { workspace, ids } = await connectRepositories(page.request, org, ['web', 'api'])
  await takeIn(page.request, org, ids[0]!, sarifOf([COOKIE]))
  const sonar = await sonarFor(at(workspace, 'web'), [XSS], [HOTSPOT])
  await open(page, org)
  await page.locator('[data-open-scanners]').click()
  await expect(page.locator('[data-no-scanners]')).toContainText(words('scanners.none.about'))
  await inBothThemes(page, 'scanners-none')
  await page.locator('[data-add-scanner]').click()
  await dialog(page).locator('[data-scanner-kind="sonarqube"]').check()
  // nothing is asked before the form is whole
  await save(page).click()
  await expect(field(page, 'address')).toHaveAttribute('aria-invalid', 'true')
  await expect(field(page, 'key')).toHaveAttribute('aria-invalid', 'true')
  await field(page, 'address').fill(SONAR)
  await field(page, 'key').fill('made-up-wrong')
  await dialog(page).locator('[data-scanner-switch="back"]').check()
  await inBothThemes(page, 'scanners-add')
  await save(page).click()
  await expect(dialog(page)).toContainText(words('scanners.refused.key'))
  await expect(field(page, 'address')).toHaveValue(SONAR)
  // a page that is loaded again has what was typed, but never the key
  await page.reload()
  await page.locator('[data-add-scanner]').click()
  await expect(dialog(page).locator('[data-scanner-kind="sonarqube"]')).toBeChecked()
  await expect(field(page, 'address')).toHaveValue(SONAR)
  await expect(field(page, 'key')).toHaveValue('')
  await expect(dialog(page).locator('[data-scanner-switch="back"]')).toBeChecked()
  expect(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))).not.toContain('made-up-wrong')
  await field(page, 'key').fill(sonar.token)
  await save(page).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(said(page)).toHaveText(words('scanners.saidAdded', { name: 'SonarQube' }))

  const scanner = page.locator('[data-scanner-of="sonarqube"]')
  await expect(scanner.locator('[data-scanner-holds]')).toHaveText('1 project · 2 open entries', { timeout: 60_000 })
  await expect(scanner.locator('[data-scanner-directions="true"]')).toBeVisible()
  await expect(scanner.locator('[data-project]')).toHaveCount(1)
  await expect(scanner.locator('[data-project-repository]')).toHaveValue(ids[0]!)
  expect(await page.content()).not.toContain(sonar.token)
  await inBothThemes(page, 'scanners-one')
  // the same one a second time is refused in words
  await page.locator('[data-add-scanner]').click()
  await dialog(page).locator('[data-scanner-kind="sonarqube"]').check()
  await field(page, 'address').fill(`${SONAR}/`)
  await field(page, 'key').fill(sonar.token)
  consoleGuard.allow(/status of 409/)
  await save(page).click()
  await expect(dialog(page)).toContainText(words('problem.scannerIsThere'))
  await page.keyboard.press('Escape')

  await page.locator('[data-back-to-list]').click()
  await page.locator('[data-finding]').filter({ hasText: 'Endpoints should not be vulnerable' }).getByRole('link').click()
  const entry = detail(page).locator('[data-entry]')
  await expect(entry).toContainText(`SonarQube ${XSS.rule}`)
  await expect(entry).toContainText(words('entry.open'))
  await expect(entry.getByRole('link')).toHaveAttribute('href', new RegExp(`^${SONAR.replaceAll('.', '\\.')}/project/issues\\?.*${sonar.entries[0]}`))
  await inBothThemes(page, 'finding-entry')

  // what is said here is written there, and what is said there holds here
  await detail(page).locator('[data-step="not_a_problem"]').click()
  await dialog(page).locator('[data-reason]').fill('The text goes through the template, which writes signs.')
  await save(page).click()
  await expect.poll(async () => (await there(sonar.entries[0]!)).resolution, { timeout: 30_000 }).toBe('FALSE-POSITIVE')
  // and the page says it by itself
  await expect(entry).toHaveAttribute('data-entry-state', 'not_a_problem')
  await there(sonar.hotspots[0]!, { status: 'REVIEWED', resolution: 'ACKNOWLEDGED' })
  const [source] = (await platformClient(page.request).call('security.sources.list', { params: { orgId: org.id } })).items
  await readAgain(page.request, org, source!.id)
  await expect.poll(async () => (await findings(page, org)).find(({ title }) => title.startsWith('Make sure using'))?.state).toBe('accepted')
  await open(page, org, '?state=accepted')
  await page.locator('[data-finding]').filter({ hasText: 'Make sure using' }).getByRole('link').click()
  await expect(detail(page).locator('[data-entry]')).toContainText(words('entry.accepted'))
  await expect(detail(page).locator('[data-event="state"]').first()).toContainText('SonarQube said it.')
})

test('a scanner that is away leaves the list as it is, and says when it was read last', async ({ page, org }) => {
  const { workspace } = await connectRepositories(page.request, org, ['web'])
  const sonar = await sonarFor(at(workspace, 'web'), [XSS], [HOTSPOT])
  const { id, lastReadAt } = await connectSonar(page.request, org, sonar, true)
  const before = await findings(page, org)
  expect(before).toHaveLength(2)
  await order('fail', { match: { path: sonar.key, times: 50 }, fault: { kind: 'status', status: 503 } })
  await open(page, org, '/scanners')
  await page.locator('[data-read-scanner]').click()
  const scanner = page.locator(`[data-scanner="${id}"]`)
  await expect(scanner.locator('[data-scanner-problem="away"]')).toHaveText(`${words('scanners.problem.away')} ${words('scanners.asBefore')}`, { timeout: 30_000 })
  await expect(scanner.locator('[data-scanner-read]')).toHaveAttribute('data-scanner-read', lastReadAt!)
  expect((await findings(page, org)).map(({ id, state, version }) => [id, state, version]).sort()).toEqual(before.map(({ id, state, version }) => [id, state, version]).sort())
  await order('fail', { clear: true, path: sonar.key })
  // its key is taken back there: a sentence that says what to do, and a new key makes it right
  await order('scannerkey', { of: 'sonarqube', key: sonar.token, revoke: true })
  await page.locator('[data-read-scanner]').click()
  await expect(scanner.locator('[data-scanner-problem="key_refused"]')).toBeVisible({ timeout: 30_000 })
  await expectNoSeriousViolations(page)
  await shot(page, 'scanners-trouble')
  const key = `${sonar.token}-new`
  await order('scannerkey', { of: 'sonarqube', key, projects: [sonar.key] })
  await scanner.locator('[data-change-scanner]').click()
  await dialog(page).locator('[data-scanner-field="key"]').fill(key)
  await save(page).click()
  await expect(scanner.locator('[data-scanner-problem]')).toHaveCount(0, { timeout: 30_000 })
  expect((await findings(page, org)).map(({ state }) => state)).toEqual(['new', 'new'])
  // paused, it is not read; removed, what it found stays
  await scanner.locator('[data-pause-scanner]').click()
  await expect(scanner.locator('[data-scanner-read]')).toContainText(words('scanners.paused'))
  await expect(scanner.locator('[data-read-scanner]')).toHaveCount(0)
  await scanner.locator('[data-remove-scanner]').click()
  await expect(dialog(page)).toContainText(words('scanners.remove.about'))
  await dialog(page).getByRole('button', { name: words('scanners.remove.save') }).click()
  await expect(page.locator('[data-no-scanners]')).toBeVisible()
  expect(await findings(page, org)).toHaveLength(2)
})

test('a project without a repository is placed by hand, also on a phone', async ({ page, org }) => {
  const { workspace, ids } = await connectRepositories(page.request, org, ['web', 'api'])
  const sonar = await sonarFor('https://git.fabrikam.test/old/place', [XSS])
  await connectSonar(page.request, org, sonar)
  expect(await findings(page, org)).toEqual([])
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, org, '/scanners')
  await expect(page.locator('[data-unplaced="1"]')).toHaveText(words('scanners.unplaced_one', { number: 1 }))
  const choice = page.locator('[data-project-repository]')
  await expect(choice).toHaveValue('')
  await expect(page.locator('[data-project-switch]')).toBeDisabled()
  await expectNoSidewaysScroll(page, 'the scanners on a phone')
  await inBothThemes(page, 'scanners-phone')
  await choice.selectOption({ label: `${workspace}/api` })
  await expect(page.locator('[data-project-switch]')).toBeChecked()
  await expect(page.locator('[data-unplaced]')).toHaveCount(0)
  await expect.poll(async () => (await findings(page, org)).map(({ repository }) => repository.id), { timeout: 60_000 }).toEqual([ids[1]])
  await page.locator('[data-project-switch]').click()
  await expect(page.locator('[data-project]')).toContainText(words('scanners.project.off'))
})

test('with the keyboard alone, also on a phone: a scanner is connected, changed, paused and removed, and the focus is never lost', async ({ page, org }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { workspace, ids } = await connectRepositories(page.request, org, ['web'])
  const sonar = await sonarFor('https://git.fabrikam.test/old/place', [XSS])
  const press = (key: string) => page.keyboard.press(key)
  /** Moves with Tab to `one`, as somebody without a mouse, and sees it there. */
  const tabTo = async (one: Locator, key = 'Tab') => {
    for (let i = 0; i < 60; i++) {
      await press(key)
      if (!(await one.evaluate((element) => element === document.activeElement))) continue
      await expectFocusInSight(page)
      return
    }
    throw new Error(`${key} does not reach ${one}`)
  }
  const kept = () => expect.poll(() => page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body), { message: 'the focus is somewhere' }).toBe(true)
  await open(page, org)
  await tabTo(page.locator('[data-open-scanners]'))
  await press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: words('scanners.title') })).toBeFocused()

  // the form opens, closes with Escape where it was opened, and is filled in the order in which it stands
  const add = page.locator('[data-add-scanner]')
  await tabTo(add)
  await press('Enter')
  await expect(dialog(page)).toBeVisible()
  await press('Escape')
  await expect(add).toBeFocused()
  await press('Enter')
  await tabTo(dialog(page).locator('input[type="radio"]:checked').first())
  await press('ArrowDown')
  await expect(dialog(page).locator('[data-scanner-kind]:checked')).toBeFocused()
  for (let i = 0; i < 6 && !(await dialog(page).locator('[data-scanner-kind="sonarqube"]').isChecked()); i++) await press('ArrowDown')
  await expect(dialog(page).locator('[data-scanner-kind="sonarqube"]')).toBeChecked()
  await tabTo(field(page, 'address'))
  await page.keyboard.type(SONAR)
  await press('Enter')
  // what is missing is where the keyboard goes
  await expect(field(page, 'key')).toHaveAttribute('aria-invalid', 'true')
  await expect(field(page, 'key')).toBeFocused()
  await page.keyboard.type(sonar.token)
  await tabTo(dialog(page).locator('[data-scanner-switch="back"]'))
  await press('Space')
  await press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await kept()
  const scanner = page.locator('[data-scanner-of="sonarqube"]')
  await expect(scanner.locator('[data-scanner-directions="true"]')).toBeVisible()
  await expect(page.locator('[data-unplaced="1"]')).toBeVisible({ timeout: 60_000 })
  await kept()

  // read now, pause and go on: the button that was pressed has the focus after it
  const read = scanner.locator('[data-read-scanner]')
  await expect(read).toBeEnabled({ timeout: 30_000 })
  await tabTo(read)
  await press('Enter')
  await expect(said(page)).toHaveText(words('scanners.saidReads', { name: 'SonarQube' }))
  await kept()
  const pause = scanner.locator('[data-pause-scanner]')
  await tabTo(pause)
  await press('Enter')
  await expect(scanner.locator('[data-scanner-read]')).toContainText(words('scanners.paused'))
  await expect(pause).toBeFocused()
  await press('Enter')
  await expect(pause).toContainText(words('scanners.pause'))
  await expect(pause).toBeFocused()

  // a project gets its repository
  const choice = page.locator('[data-project-repository]')
  await tabTo(choice)
  await page.keyboard.type(`${workspace}/web`)
  await expect(page.locator('[data-project-switch]')).toBeChecked()
  await kept()
  await expect.poll(async () => (await findings(page, org)).map(({ repository }) => repository.id), { timeout: 60_000 }).toEqual([ids[0]])

  // change, then remove: the dialog gives the focus back, and after the last one is gone the page has it
  await tabTo(scanner.locator('[data-change-scanner]'), 'Shift+Tab')
  await press('Enter')
  await tabTo(dialog(page).locator('[data-scanner-switch="back"]'))
  await press('Space')
  await tabTo(save(page))
  await press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(scanner.locator('[data-scanner-directions="false"]')).toBeVisible()
  await expect(scanner.locator('[data-change-scanner]')).toBeFocused()
  await tabTo(scanner.locator('[data-remove-scanner]'))
  await press('Enter')
  await tabTo(dialog(page).getByRole('button', { name: words('scanners.remove.save') }))
  await press('Enter')
  await expect(page.locator('[data-no-scanners]')).toBeVisible()
  await kept()
})

test('what one start repairs: chosen by severity and number, started once, no more at once than the settings say', async ({ page, org, consoleGuard }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { workspace, ids } = await connectRepositories(page.request, org, ['shop', 'billing', 'web'])
  const snyk = await snykFor([
    { repository: at(workspace, 'shop'), entries: [LODASH, { ...LODASH, key: 'SNYK-JS-LODASH-590103', title: 'Prototype Pollution', severity: 'high', problems: ['CVE-2020-8203'], dependency: { ...LODASH.dependency, fixedIn: '4.17.20' } }, MINIMIST, NO_FIX] },
    { repository: at(workspace, 'billing'), entries: [LODASH] }, { repository: at(workspace, 'web'), entries: [MINIMIST] },
  ])
  await connectSnyk(page.request, org, snyk)
  await takeIn(page.request, org, ids[0]!, sarifOf([SQL, { ...SQL, path: 'src/people.ts' }, { ...SQL, path: 'src/stock.ts' }]))
  await open(page, org)
  await expect(groups(page)).toHaveAttribute('data-repair-groups', '2')
  await expect(groups(page).locator('[data-at-once="5"]')).toHaveText(words('batch.atOnce_other', { number: 5 }))
  await expect(groups(page).locator('[data-group="packages"]')).toContainText('Raise 2 packages in 3 repositories')
  await expect(groups(page).locator('[data-group="packages"]')).toContainText('closes 5 entries of Snyk')
  await expect(groups(page).locator('[data-group]').filter({ hasText: 'One rule in 3 files' })).toContainText('closes 3 entries of Made-up Scanner')
  await expect(groups(page).locator('[data-no-fix="1"]')).toContainText(words('batch.noFix_one', { number: 1 }))
  await inBothThemes(page, 'groups')

  await groups(page).locator('[data-group="packages"] [data-group-start]').click()
  const chosen = dialog(page).locator('[data-group-chosen]')
  await expect(chosen).toHaveAttribute('data-group-chosen', '3')
  await expect(chosen.locator('[data-package="lodash"]').first()).toContainText('4.17.15 → 4.17.21')
  await expect(chosen.locator('[data-package="lodash"]').first()).toContainText(words('batch.step.small'))
  await inBothThemes(page, 'groups-start')
  // only what is high: the repository with the other package is left out
  await dialog(page).locator('[data-group-from]').selectOption('high')
  await expect(chosen).toHaveAttribute('data-group-chosen', '2')
  await dialog(page).locator('[data-group-most]').fill('0')
  await expect(save(page)).toBeDisabled()
  await expect(dialog(page)).toContainText(words('batch.start.mostWrong', { max: 100 }))
  await dialog(page).locator('[data-group-most]').fill('1')
  await expect(chosen).toHaveAttribute('data-group-chosen', '1')
  await expect(chosen).toContainText('closes 2 entries of Snyk')
  await dialog(page).locator('[data-group-from]').selectOption('medium')
  await expect(chosen).toHaveAttribute('data-group-chosen', '3')

  // one at a time
  await platformClient(page.request).call('security.settings.set', { params: { orgId: org.id }, body: { ...(({ acceptNeedsAdmin, tellFrom, version }) => ({ acceptNeedsAdmin, tellFrom, version }))(await platformClient(page.request).call('security.settings.get', { params: { orgId: org.id } })), repairsAtOnce: 1 } })
  await save(page).dblclick()
  await expect(dialog(page)).toHaveCount(0)
  await expect(said(page)).toHaveText(words('batch.begun_other', { number: 3 }))
  const batch = page.locator('[data-batch]')
  await expect(batch).toHaveCount(1)
  await expect(batch.locator('[data-piece-state="working"]')).toHaveCount(1, { timeout: 60_000 })
  // the made-up repositories cannot be cloned, so a repair is over soon: `cowork-scanners-repair.e2e.ts` looks at one that goes on
  consoleGuard.allow(/status of 409/)
  await batch.locator('[data-batch-stop]').click()
  await expect(said(page)).toHaveText(words('batch.stopped'))
  await expect(batch).toContainText(words('batch.isStopped'))
  await expect(batch.locator('[data-batch-stop]')).toHaveCount(0)
  // the runner of the machine itself clones nothing: there the repair that has begun goes on, and its group with it
  if (runnerContainers()) {
    const over = page.locator('[data-batches-ended="1"]')
    await over.locator('summary').click({ timeout: 60_000 })
    await expect(over.locator('[data-piece-why="stopped"]').first()).toBeVisible()
  } else await expect(batch.locator('[data-piece-state="working"]')).toHaveCount(1)
  await expect(groups(page).locator('[data-group="packages"] [data-group-start]')).toBeVisible()
  await inBothThemes(page, 'groups-stopped')
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'the groups on a phone')
  await expectNoSeriousViolations(page)
  await groups(page).scrollIntoViewIfNeeded()
  await shot(page, 'groups-phone')
})

test('who sees what, and nothing of it while the switch is off', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 40[34]/)
  await page.setViewportSize({ width: 1280, height: 800 })
  const { workspace } = await connectRepositories(page.request, org, ['web', 'api'])
  const sonar = await sonarFor(at(workspace, 'web'), [XSS, { ...XSS, file: 'src/find.ts' }])
  await connectSonar(page.request, org, sonar)
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    await signInAs(page, email, `/o/${org.slug}/agents/security`)
    await expect(page.locator('[data-security-page][data-ready]')).toBeVisible()
    await expect(groups(page).locator('[data-group]')).toHaveCount(1)
    await expect(groups(page).locator('[data-group-start]')).toHaveCount(role === 'editor' ? 1 : 0)
    await page.locator('[data-open-scanners]').click()
    await expect(page.locator('[data-scanner]')).toHaveCount(1)
    await expect(page.locator('[data-add-scanner], [data-change-scanner], [data-remove-scanner], [data-pause-scanner], [data-project-repository], [data-project-switch]')).toHaveCount(0)
    await expect(page.locator('[data-read-scanner]')).toHaveCount(role === 'editor' ? 1 : 0)
    await expect(page.locator('[data-project]')).toContainText(words('scanners.project.of', { repository: `${workspace}/web` }))
  }
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setFindings(page.request, org, false)
  await page.goto(`/o/${org.slug}/agents/security/scanners`)
  await expect(page.locator('[data-scanners-page]')).toHaveCount(0)
  await expect(page.getByText(en('web.flags.disabled')).first()).toBeVisible()
  await setFindings(page.request, org, true)
})

test('@speed 1,000 entries: the page with its groups is there in less than a second', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  const { workspace, ids } = await connectRepositories(page.request, org, ['web', 'api'])
  await takeIn(page.request, org, ids[0]!, sarifOf(many(700)))
  const snyk = await snykFor([{ repository: at(workspace, 'api'), entries: Array.from({ length: 300 }, (_, n) => ({ ...LODASH, key: `SNYK-JS-MADEUP-${n}`, problems: [`CVE-2026-${10_000 + n}`], dependency: { name: `made-up-${n % 60}`, version: '1.0.0', fixedIn: `1.${n % 7}.${(n % 5) + 1}` } })) }])
  await connectSnyk(page.request, org, snyk)
  await page.goto(`/o/${org.slug}/agents`)
  const times: number[] = []
  for (let n = 0; n <= 20; n++) {
    await expect(page.locator('[data-open-security]')).toBeVisible()
    const began = Date.now()
    await page.locator('[data-open-security]').click()
    await expect(page.locator('[data-found="1000"]')).toBeVisible()
    await expect(groups(page).locator('[data-group]').first()).toBeVisible()
    // the first one loads the program of the page, which the development server puts together at that moment
    if (n > 0) times.push(Date.now() - began)
    await page.goBack()
  }
  times.sort((a, b) => a - b)
  console.log(`the page with 1,000 entries and its groups: ${times.join(', ')} ms`)
  if (await budgetCounts(page)) expect(times[Math.ceil(times.length * 0.95) - 1]!).toBeLessThan(1_000)
})
