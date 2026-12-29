/**
 * SHL-6: the page of one automation and the page of one run on the new screens (docs/specs/automations.md#the-page-of-one-automation), on the
 * local stack; no runner needed.
 *
 * - The owner: the page begins with the form; the state, the next run, Run now and Turn off stand in the bar and nowhere else; a slow answer and
 *   a double click start one run; what came of Save is said beside Save; the menu leads to the test, the runs and all automations; Delete asks,
 *   gives the focus back, says why it was refused and deletes; one that somebody else deleted meanwhile.
 * - A Viewer reads: no button that would be refused. Light and dark, 1440 to 320 pixels, a finger on a phone, the keyboard.
 * - One run: its status and the way to its automation in the bar, the reason and what it was allowed on the page.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const VIC = 'viewer@acme.test'
const HOST = 'hooks.example.test'

const pageOf = (team: SpecsTeam, rest = '') => `${specsPaths.project(team.orgSlug, 'AUT')}/automations${rest}`
const bar = (page: Page) => page.locator('[data-page-bar]')
const state = (page: Page) => bar(page).locator('[data-automation-state]')
const runNow = (page: Page) => bar(page).locator('[data-automation-run-now]')
const toggle = (page: Page) => bar(page).locator('[data-automation-toggle]')
const field = (page: Page, name: string) => page.locator(`[data-automation-field="${name}"]`)
const history = (page: Page) => page.locator('[data-automation-run]')
const saved = (page: Page) => page.locator('[data-automation-saved]')
const deletes = (page: Page) => page.locator('[data-settings-dialog="delete-automation"]')

async function menu(page: Page): Promise<Locator> {
  await bar(page).locator('[data-page-bar-menu]').click()
  await expect(page.getByRole('menu')).toBeVisible()
  return page.getByRole('menu')
}

const inView = (locator: Locator) => locator.evaluate((el) => {
  const { top, bottom } = el.getBoundingClientRect()
  return top >= 0 && bottom <= window.innerHeight
})
const topOf = (locator: Locator) => locator.evaluate((el) => Math.round(el.getBoundingClientRect().top))

/** An automation that calls a webhook which nobody answers: its runs need no model and no container. */
async function webhook(team: SpecsTeam, projectId: string, name: string, body: object = {}): Promise<string> {
  const { automation } = await clientOf(team).call('specs.automations.create', {
    params: { orgId: team.orgId, projectId },
    body: {
      name,
      trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Europe/London' },
      action: { type: 'webhook', url: `https://${HOST}/night`, method: 'POST', headers: {}, bodyTemplate: '' },
      restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 24, cloudTaskPermissionMode: 'safe', mayChangeWorkItemStatus: false, mayOpenPullRequests: false, webhookAllowedHosts: [HOST], allowedSourceSlugs: [] },
      ...body,
    },
  })
  return automation.id
}

test('SHL-6: one automation: the form first, its state and buttons in the bar, what came of Save beside Save, and Delete, refused and done', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Order app', key: 'AUT' })
  const id = await webhook(team, project.id, 'Tell the night shift')
  const second = await webhook(team, project.id, 'Tell the day shift', { trigger: { type: 'document_edited' } })
  const runs = async (automationId = id) => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId }, query: {} })).items
  const page = team.owner.page

  // with the switch off the page is the one of before
  await setNewScreens(team, false)
  await openShown(page, team, pageOf(team, `/${id}`), field(page, 'name'))
  await expect(page.locator('[data-automation-controls] [data-automation-run-now]')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)

  await setNewScreens(team, true)
  await reloadShown(page, team, field(page, 'name'))
  await expect(bar(page).getByRole('heading', { level: 1 })).toHaveText('Tell the night shift')
  await expect(state(page)).toHaveText(en('specs.automations.state.active'))
  await expect(bar(page)).toContainText(/Next run/)
  // the form begins at the top; what goes with it stands beside it, and no button is there twice
  expect(await topOf(page.locator('[data-automation-form]'))).toBeLessThanOrEqual(160)
  expect(await topOf(page.locator('[data-automation-beside]'))).toBe(await topOf(page.locator('[data-automation-form]')))
  for (const name of ['run-now', 'toggle', 'delete']) await expect(page.locator(`[data-automation-page] [data-automation-${name}]`)).toHaveCount(0)
  await expect(page.locator('[data-automation-run-as]')).toHaveText(en('specs.automations.detail.runAs', { person: 'Olivia Owner' }))
  await expect(page.locator('[data-automation-summary]')).toContainText('09:00')

  // a slow answer and a second press: one run, and the page says that it started
  let presses = 0
  await page.route('**/run-now', async (route) => {
    presses++
    await new Promise((go) => setTimeout(go, 1_000))
    await route.continue()
  })
  await runNow(page).dblclick()
  await expect(runNow(page)).toHaveAttribute('aria-disabled', 'true')
  await runNow(page).click({ force: true })
  await expect(saved(page)).toHaveText(en('specs.automations.detail.runQueued'))
  await expect(history(page)).toHaveCount(1)
  expect(presses, 'requests to start a run').toBe(1)
  expect(await runs()).toHaveLength(1)
  await page.unroute('**/run-now')

  // off and on from the keyboard: the focus stays on the button, and one that is off offers Turn on first
  await toggle(page).focus()
  await page.keyboard.press('Enter')
  await expect(state(page)).toHaveText(en('specs.automations.state.disabled'))
  await expect(toggle(page)).toHaveText(en('specs.automations.detail.turnOn'))
  await expect(toggle(page)).toHaveAttribute('data-primary', '')
  await expect(toggle(page)).toBeFocused()
  await expect(bar(page)).not.toContainText(/Next run/)
  await page.keyboard.press('Enter')
  await expect(state(page)).toHaveText(en('specs.automations.state.active'))
  await expect(toggle(page)).not.toHaveAttribute('data-primary', '')

  // Save stands far below the top of the page: what came of it is said there, in sight
  const save = page.locator('[data-automation-save]')
  await field(page, 'name').fill('Tell the late shift')
  await save.click()
  await expect(saved(page)).toHaveText(en('specs.automations.editor.saved'))
  expect(await inView(saved(page)), 'the words are in sight').toBe(true)
  await expect(page.locator('[data-automation-form] [data-automation-saved]')).toHaveCount(1)
  await expect(bar(page).getByRole('heading', { level: 1 })).toHaveText('Tell the late shift')
  await field(page, 'name').fill('')
  await save.click()
  await expect(field(page, 'name')).toBeFocused()
  await expect(saved(page)).toHaveCount(0)
  await expect(page.locator('[data-specs-problem]')).toContainText(en('specs.automations.editor.fix'))
  await field(page, 'name').fill('Tell the late shift')
  await expect(page.locator('[data-specs-problem]')).toHaveCount(0)
  // somebody else saved meanwhile: also said there, and Cancel reads theirs
  await client.call('specs.automations.update', { params: { orgId: team.orgId, automationId: id }, body: { name: 'Renamed by somebody' } })
  await field(page, 'maxRunsPerDay').fill('7')
  consoleGuard.allow(/409/)
  await save.click()
  const conflict = page.locator('[data-automation-form] [data-specs-problem]')
  await expect(conflict).toContainText(en('specs.automations.errors.versionConflict'))
  expect(await inView(conflict), 'the conflict is in sight').toBe(true)
  await page.locator('[data-automation-cancel]').click()
  await expect(field(page, 'name')).toHaveValue('Renamed by somebody')
  await expect(page.locator('[data-specs-problem]')).toHaveCount(0)

  // the menu: the test, the runs of this one, all of them
  await (await menu(page)).locator('[data-automation-go-to-test]').click()
  await expect(page.locator('[data-automation-test] h2')).toBeFocused()
  await (await menu(page)).getByRole('menuitem', { name: en('specs.automations.detail.itsRuns') }).click()
  await expect(page.locator('[data-automation-runs-page]')).toBeVisible()
  expect(new URL(page.url()).searchParams.get('automation')).toBe(id)
  await page.goBack()
  await expect(field(page, 'name')).toHaveValue('Renamed by somebody')
  await (await menu(page)).locator('[data-automations-back]').click()
  await expect(page.locator('[data-automations-home]')).toBeVisible()

  // one that waits for an event has no next run; Delete asks first and gives the focus back
  await openShown(page, team, pageOf(team, `/${second}`), field(page, 'name'))
  await expect(state(page)).toBeVisible()
  await expect(bar(page)).not.toContainText(/Next run/)
  await (await menu(page)).locator('[data-automation-delete]').click()
  await expect(deletes(page)).toContainText(en('specs.automations.detail.deleteConfirm', { name: 'Tell the day shift' }))
  await page.keyboard.press('Escape')
  await expect(deletes(page)).toHaveCount(0)
  await expect(bar(page).locator('[data-page-bar-menu]')).toBeFocused()
  // refused: the dialog stays and says why, and the automation is there
  consoleGuard.allow(/503/)
  await page.route(`**/automations/${second}`, (route) => (route.request().method() === 'DELETE' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'x' } }) }) : route.continue()))
  await (await menu(page)).locator('[data-automation-delete]').click()
  const yes = deletes(page).getByRole('button', { name: en('specs.automations.detail.deleteYes') })
  await yes.click()
  await expect(deletes(page).getByRole('alert')).toBeVisible()
  await expect(yes).toBeEnabled()
  await page.unroute(`**/automations/${second}`)
  await yes.click()
  await expect(page.locator('[data-automations-home]')).toBeVisible()
  expect((await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: project.id } })).items.map((a) => a.id)).toEqual([id])

  // one that somebody else deleted: its page says so, with no button that does nothing
  consoleGuard.allow(/404/)
  await page.goto(pageOf(team, `/${second}`))
  await expect(page.locator('[data-specs-problem]')).toBeVisible()
  await expect(bar(page).getByRole('heading', { level: 1 })).toHaveText(en('specs.automations.editor.oneTitle'))
  await expect(runNow(page)).toHaveCount(0)
  await expect(state(page)).toHaveCount(0)

  // a new one: its bar says so, and it is made and opened by one press
  await openShown(page, team, pageOf(team, '/new'), field(page, 'name'))
  await expect(bar(page).getByRole('heading', { level: 1 })).toHaveText(en('specs.automations.editor.newTitle'))
  expect(await topOf(page.locator('[data-automation-form]'))).toBeLessThanOrEqual(160)
  await expect(page.locator('[data-automation-beside]')).toHaveCount(0)
  await field(page, 'name').fill('Look at the code')
  await field(page, 'actionType').selectOption('agent_prompt')
  await page.locator('[data-automation-save]').click()
  await expect(page.locator('[data-specs-problem]')).toContainText(en('specs.automations.editor.fix'))
  await field(page, 'agentInstructions').fill('Look at what changed.')
  await page.locator('[data-automation-save]').click()
  await expect(bar(page).getByRole('heading', { level: 1 })).toHaveText('Look at the code')
  await expect(state(page)).toHaveText(en('specs.automations.state.active'))
})

test('SHL-6: one automation and one run for a Viewer, in light and dark, at every width and with a finger', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
  const client = clientOf(team)
  await setNewScreens(team, true)
  const project = await createProject(team, { name: 'Order app', key: 'AUT', visibility: 'organisation' })
  await addProjectMember(team, project.id, VIC, 'viewer')
  const long = 'Tell everybody who works at night which orders could not be sent and why, before the first lorry leaves the yard'
  const id = await webhook(team, project.id, long, { restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 1, cloudTaskPermissionMode: 'safe', mayChangeWorkItemStatus: false, mayOpenPullRequests: false, webhookAllowedHosts: [HOST], allowedSourceSlugs: [] } })
  const start = async () => (await client.call('specs.automations.runNow', { params: { orgId: team.orgId, automationId: id } })).run
  const first = await start()
  const skipped = await start()
  expect([first.status === 'skipped', skipped.status]).toEqual([false, 'skipped'])
  const [owner, vic] = [team.owner.page, team.people[VIC]!.page]

  // a Viewer reads all of it and gets the search and the agent where others change it
  await openShown(vic, team, pageOf(team, `/${id}`), field(vic, 'name'))
  await expect(field(vic, 'name')).toBeDisabled()
  await expect(state(vic)).toBeVisible()
  await expect(bar(vic).locator('[data-bar-action="search"]')).toBeVisible()
  await expect(vic.locator('[data-automation-test]')).toHaveCount(0)
  const entries = await menu(vic)
  await expect(entries.getByRole('menuitem', { name: en('specs.automations.detail.itsRuns') })).toBeVisible()
  for (const name of ['run-now', 'toggle', 'delete', 'go-to-test']) await expect(vic.locator(`[data-automation-${name}]`)).toHaveCount(0)
  await vic.keyboard.press('Escape')
  await expect(history(vic)).toHaveCount(2)
  await expectNoSeriousViolations(vic)

  await openShown(owner, team, pageOf(team, `/${id}`), history(owner).first())
  const size = owner.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await owner.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(owner)
  }
  await owner.emulateMedia({ colorScheme: 'light' })
  for (const width of [1440, 1280, 1024, 768, 640, 390, 320]) {
    await owner.setViewportSize({ width, height: 900 })
    await expect.poll(() => sideways(owner), { message: `no sideways scroll at ${width} px` }).toEqual([])
    expect(await topOf(owner.locator('[data-automation-form]')), `the form at ${width} px`).toBeLessThanOrEqual(160)
  }
  await owner.setViewportSize(size)

  // on a phone the buttons are in the menu, and the test and the runs stand below the form
  const phone = await browser.newContext({ storageState: await owner.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const touched = await phone.newPage()
    await touched.goto(pageOf(team, `/${id}`))
    await expect(history(touched)).toHaveCount(2)
    expect(await topOf(touched.locator('[data-automation-beside]'))).toBeGreaterThan(await topOf(touched.locator('[data-automation-save]')))
    await bar(touched).locator('[data-page-bar-menu]').tap()
    await expect(touched.getByRole('menu')).toContainText(long)
    // what lies behind an open menu is hidden from everybody, so only the menu is looked at
    await expectNoSeriousViolations(touched, { include: '[role="menu"]' })
    await touched.getByRole('menu').locator('[data-automation-go-to-test]').tap()
    await expect(touched.getByRole('menu')).toHaveCount(0)
    await expect(touched.locator('[data-automation-test] h2')).toBeFocused()
    expect(await inView(touched.locator('[data-automation-test] h2')), 'the test is in sight').toBe(true)
    await bar(touched).locator('[data-page-bar-menu]').tap()
    const off = touched.getByRole('menu').locator('[data-automation-toggle="off"]')
    const inBar = bar(touched).locator('[data-automation-toggle="off"]')
    await ((await off.count()) > 0 ? off.tap() : inBar.tap())
    await expect.poll(async () => (await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId: id } })).automation.enabled).toBe(false)
  } finally {
    await phone.close()
  }

  // one run that did not start: its status and the way back in the bar, the reason and the facts on the page
  await openShown(vic, team, pageOf(team, `/runs/${skipped.id}`), vic.locator('[data-automation-run-page]'))
  await expect(bar(vic).getByRole('heading', { level: 1 })).toHaveText(en('specs.automations.run.title', { name: long }))
  await expect(bar(vic).locator('[data-run-status="skipped"]')).toHaveText(en('specs.automations.runStatus.skipped'))
  await expect(vic.locator('[data-automation-run-page] [data-run-status]')).toHaveCount(0)
  await expect(vic.locator('[data-automation-run-page] [data-run-reason]')).toContainText(en('specs.automations.errors.dailyLimit'))
  expect(await topOf(vic.locator('[data-automation-run-page]'))).toBeLessThanOrEqual(160)
  for (const colorScheme of ['light', 'dark'] as const) {
    await vic.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(vic)
  }
  for (const width of [1440, 1280, 640, 390, 320]) {
    await vic.setViewportSize({ width, height: 900 })
    await expect.poll(() => sideways(vic), { message: `no sideways scroll of a run at ${width} px` }).toEqual([])
  }
  await vic.setViewportSize(size)
  await (await menu(vic)).getByRole('menuitem', { name: en('specs.automations.detail.itsRuns') }).click()
  await expect(vic.locator('[data-automation-runs-page]')).toBeVisible()
  await vic.goBack()
  await bar(vic).locator('[data-run-back]').click()
  await expect(field(vic, 'name')).toHaveValue(long)
})
