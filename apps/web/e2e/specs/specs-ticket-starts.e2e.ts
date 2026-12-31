/**
 * DOR-7 (#2312): **Starts from a ticket** on the organisation's page Automations, on the local stack and its made-up Jira
 * (`infra/dev/fake-documents.ts`). What an agent does in a ticket then is in `specs-ticket-agents.e2e.ts`.
 *
 * - An Owner reads what is missing, with the way to it; switches both ways on by keyboard; chooses who may start and where it works; and what the
 *   agent writes. The label is the project's automation. Two tabs: the second one is told, and nothing is overwritten.
 * - Who may not: a Viewer reads the projects that they see and changes nothing, also not through the API; another organisation finds nothing.
 * - What fails: a tracker that refuses, a server that answers 500, an answer that takes 5 seconds, the switch off.
 * - A team of Linear (DOR-8, #2313) stands beside the project of Jira, with the same switches.
 * - A thousand projects in light and dark, from 1440 to 360 pixels: at once there, found by a search, nothing sideways, axe.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { TicketStartsProject } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { copiedIssues, ownLinear } from './support/own-issues.ts'
import { connected, copied, inStep, order, ownJira, type Jira } from './support/own-jira.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const FLAGS = ['cloud.ticket_agents', 'cloud.start_outside'] as const
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const ADMIN = 'admin@acme.test'
const t = (key: string, values?: Record<string, string | number>) => en(`specs.automations.tickets.${key}`, values)

const url = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/automations`
const card = (page: Page) => page.locator('section[aria-labelledby="settings-ticket-starts"]')
const writes = (page: Page) => page.locator('[data-ticket-writes]')
const row = (page: Page, name: string) => card(page).getByRole('row').filter({ hasText: name })
const toggle = (of: Locator, what: 'label' | 'assigned' | 'mentioned') => of.locator(`[data-ticket-switch="${what}"]`)
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="ticket-starts"]')
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) }

async function turn(team: SpecsTeam, on: boolean): Promise<void> {
  for (const flag of FLAGS) await setFlag(flag, ...(on ? ['--enabled', 'true', '--allow-org', team.orgSlug] : ['--remove-allow-org', team.orgSlug]))
}
const sideways = (page: Page) => page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main *, dialog *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 1 && getComputedStyle(e).overflowX !== 'visible' && !e.classList.contains('sr-only')).map((e) => e.outerHTML.slice(0, 200)))

/** A project of Specs with a copied project of Jira; `ready`: with all that an agent needs. */
async function shopOf(team: SpecsTeam, ready: boolean): Promise<{ jira: Jira; projectId: string; trackerId: string }> {
  const { id: projectId } = await createProject(team, { name: 'Shop', key: 'SHP' })
  const jira = await ownJira(1)
  const trackerId = await copied(team, projectId, await connected(team, jira), jira, 1)
  if (ready) await inStep(team, trackerId, jira)
  return { jira, projectId, trackerId }
}

let used: SpecsTeam[] = []
test.afterEach(async () => {
  for (const team of used) await turn(team, false).catch(() => {})
  used = []
})
const withSwitch = async (team: SpecsTeam): Promise<SpecsTeam> => {
  used.push(team)
  await turn(team, true)
  return team
}

test('an Owner reads what is missing, switches both ways on, chooses who and where, and what the agent writes', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  // what another tab changed, and an automation that has no repository yet
  consoleGuard.allow(/status of 409/)
  const team = await withSwitch(await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }]))

  await test.step('nothing there yet: the page says what to do first', async () => {
    await openShown(page, team, url(team), card(page).getByText(t('empty')))
    await expect(card(page).getByText(t('emptyHint'))).toBeVisible()
    await expect(card(page).getByRole('searchbox')).toHaveCount(0)
    await expect(writes(page).getByRole('switch')).toHaveCount(3)
    await expectNoSeriousViolations(page)
  })

  const { jira, projectId, trackerId } = await shopOf(team, false)
  await addProjectMember(team, projectId, EDITOR, 'editor')
  const line = row(page, jira.name)

  await test.step('one project that is only read: both ways wait, and a link leads to what is missing', async () => {
    await openShown(page, team, url(team), line)
    await expect(line.locator('[data-ticket-state="sync_off"]')).toContainText(t('missing.syncOff'))
    await expect(line.getByRole('link', { name: t('setUpOf', { name: jira.name }) })).toHaveAttribute('href', `/o/${team.orgSlug}/specs/SHP/settings/tickets?sync=${trackerId}`)
    await expect(toggle(line, 'assigned')).toBeDisabled()
    await expect(toggle(line, 'mentioned')).toBeDisabled()
    await expect(line.locator('[data-ticket-who]')).toHaveText(new RegExp(`${t('who.nobody')}$`))
    await inStep(team, trackerId, jira)
    await openShown(page, team, url(team), line)
    await expect(line.locator('[data-ticket-state]')).toHaveCount(0)
  })

  await test.step('switched on with the keyboard: the focus stays, and it is said', async () => {
    await toggle(line, 'assigned').focus()
    await page.keyboard.press('Space')
    await expect(toggle(line, 'assigned')).toBeChecked()
    await expect(toggle(line, 'assigned')).toBeFocused()
    await expect(card(page).locator('[data-ticket-said]')).toHaveText(t('said.on', { what: t('column.assigned'), name: jira.name }))
    await page.keyboard.press('Tab')
    await expect(toggle(line, 'mentioned')).toBeFocused()
    await page.keyboard.press('Space')
    await expect(toggle(line, 'mentioned')).toBeChecked()
    await expect(line.locator('[data-ticket-who]')).toHaveText(new RegExp(`${t('who.editors')}$`))
    await shot(page, 'settings')
  })

  await test.step('who may start and where: a dialog, by keyboard, that sends only what is another one', async () => {
    await page.keyboard.press('Tab')
    await expect(line.locator('[data-ticket-change]')).toBeFocused()
    await page.keyboard.press('Enter')
    const save = dialog(page).locator('[data-ticket-save]')
    await expect(dialog(page).locator('[data-ticket-role]')).toHaveCount(3)
    await expect(save).toBeDisabled()
    for (const role of ['owner', 'admin', 'editor']) await dialog(page).locator(`[data-ticket-role="${role}"]`).uncheck()
    await expect(dialog(page).getByRole('alert')).toHaveText(t('dialog.nobody'))
    await expect(save).toBeDisabled()
    await dialog(page).locator('[data-ticket-add-person]').selectOption(userIdOf(team, EDITOR))
    await expect(dialog(page).locator('[data-ticket-people] li')).toHaveCount(1)
    await expect(dialog(page).getByText(t('dialog.noRepository'))).toBeVisible()
    await expect(dialog(page).getByText(t('dialog.account', { account: jira.writer.split('@')[0]! }))).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, 'dialog')
    // Escape saves nothing
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(line.locator('[data-ticket-change]')).toBeFocused()
    await line.locator('[data-ticket-change]').click()
    await expect(dialog(page).locator('[data-ticket-role="editor"]')).toBeChecked()
    await dialog(page).locator('[data-ticket-role="editor"]').uncheck()
    await dialog(page).locator('[data-ticket-add-person]').selectOption(userIdOf(team, EDITOR))
    await save.focus()
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toHaveCount(0)
    await expect(line.locator('[data-ticket-who]')).toContainText('Eddie Editor')
    await expect(line.locator('[data-ticket-who]')).not.toContainText(t('who.editors'))
  })

  await test.step('two tabs: what somebody else changed is shown, and not overwritten', async () => {
    const other = await page.context().newPage()
    try {
      await openShown(other, team, url(team), row(other, jira.name))
      await toggle(row(other, jira.name), 'mentioned').click()
      await expect(toggle(row(other, jira.name), 'mentioned')).not.toBeChecked()
      await toggle(line, 'assigned').click()
      await expect(card(page).locator('[data-ticket-problem]')).toContainText(t('changedMeanwhile'))
      await expect(toggle(line, 'mentioned')).not.toBeChecked()
      await expect(toggle(line, 'assigned')).toBeChecked()
      // after a look at it, it works
      await toggle(line, 'assigned').click()
      await expect(toggle(line, 'assigned')).not.toBeChecked()
      await expect(card(page).locator('[data-ticket-problem]')).toHaveCount(0)
    } finally {
      await other.close()
    }
  })

  await test.step('what the agent writes: saved at once, and there after a reload', async () => {
    await writes(page).locator('[data-ticket-writes-switch="questions"]').click()
    await expect(writes(page).locator('[data-ticket-writes-switch="questions"]')).not.toBeChecked()
    await openShown(page, team, url(team), line)
    await expect(writes(page).locator('[data-ticket-writes-switch="questions"]')).not.toBeChecked()
    await expect(writes(page).locator('[data-ticket-writes-switch="status"]')).toBeChecked()
    await expectNoSeriousViolations(page)
  })

  await test.step('the label is the automation of the project, and says why it cannot be switched on', async () => {
    await toggle(line, 'label').click()
    await expect(card(page).locator('[data-ticket-problem]')).toContainText(t('refused', { name: jira.name }))
    await expect(toggle(line, 'label')).not.toBeChecked()
  })
})

test('a team of Linear beside a project of Jira: what is missing, and the same switches', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await withSwitch(await specsTeam(browser, []))
  const { jira, projectId } = await shopOf(team, true)
  const issues = await ownLinear()
  await issues.add({ title: 'One' })
  const params = { orgId: team.orgId, trackerId: await copiedIssues(team, projectId, issues, 1) }
  const client = clientOf(team)
  const line = row(page, issues.project.name)

  await client.call('specs.trackerSync.update', { params, body: { on: true } })
  await openShown(page, team, url(team), line)
  await expect(line).toContainText('Linear')
  await expect(line.locator('[data-ticket-state="no_webhook"]')).toContainText(t('missing.noWebhook'))
  await expect(toggle(line, 'assigned')).toBeDisabled()

  const { sync } = await client.call('specs.trackerSync.makeWebhook', { params, body: { by: 'person' } })
  await client.call('specs.trackerSync.makeWebhook', { params, body: { by: 'person', secret: await issues.hook({ url: sync.webhook!.url!, secret: '' }) } })
  await openShown(page, team, url(team), line)
  await expect(line.locator('[data-ticket-state="no_writer"]')).toContainText(t('missing.noWriter'))

  await client.call('specs.trackerSending.start', { params, body: { credential: { token: issues.tokens.writer } } })
  await openShown(page, team, url(team), line)
  for (const of of [row(page, jira.name), line]) {
    for (const what of ['assigned', 'mentioned'] as const) {
      await toggle(of, what).click()
      await expect(toggle(of, what)).toBeChecked()
    }
    await expect(of.locator('[data-ticket-state]')).toHaveCount(0)
    await expect(of.locator('[data-ticket-who]')).toHaveText(new RegExp(`${t('who.editors')}$`))
  }
  await line.locator('[data-ticket-change]').click()
  await expect(dialog(page).locator('[data-ticket-role]')).toHaveCount(3)
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(line.locator('[data-ticket-change]')).toBeFocused()
  for (const [colorScheme, width] of [['light', 1440], ['dark', 390]] as const) {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width, height: 900 })
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await shot(page, `linear-${colorScheme}-${width}`)
  }
})

test('who may not: a Viewer reads and changes nothing, an Admin may, and another organisation finds nothing', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await withSwitch(await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }, { email: EDITOR, orgRole: 'editor' }, { email: ADMIN, orgRole: 'admin' }]))
  const { jira, projectId, trackerId } = await shopOf(team, true)
  const params = { orgId: team.orgId, trackerId }

  const viewer = team.people[VIEWER]!
  // who sees no project of Specs sees no line of it
  await openShown(viewer.page, team, url(team), card(viewer.page))
  await expect(card(viewer.page).getByText(t('empty'))).toBeVisible()
  await addProjectMember(team, projectId, VIEWER, 'viewer')
  await openShown(viewer.page, team, url(team), row(viewer.page, jira.name))
  await expect(card(viewer.page).locator('[data-ticket-readonly]')).toHaveText(t('adminsOnly'))
  await expect(card(viewer.page).locator('[data-ticket-change]')).toHaveCount(0)
  for (const what of ['label', 'assigned', 'mentioned'] as const) await expect(toggle(row(viewer.page, jira.name), what)).toBeDisabled()
  await expect(writes(viewer.page).getByRole('switch').first()).toBeDisabled()
  await expectNoSeriousViolations(viewer.page)
  for (const who of [viewer, team.people[EDITOR]!]) {
    await expect(clientOf(team, who).call('ticketStarts.update', { params, body: { assigned: true, version: 0 } })).rejects.toMatchObject({ status: 403 })
    await expect(clientOf(team, who).call('ticketStarts.updateWriting', { params: { orgId: team.orgId }, body: { status: false, version: 0 } })).rejects.toMatchObject({ status: 403 })
  }

  const admin = team.people[ADMIN]!
  await openShown(admin.page, team, url(team), row(admin.page, jira.name))
  await toggle(row(admin.page, jira.name), 'assigned').click()
  await expect(toggle(row(admin.page, jira.name), 'assigned')).toBeChecked()
  // asked with the wrong organisation: as if it were not there
  await expect(clientOf(team).call('ticketStarts.read', { params: { orgId: randomUUID(), trackerId } })).rejects.toMatchObject({ status: 404 })
  await expect(clientOf(team).call('ticketStarts.read', { params: { orgId: team.orgId, trackerId: randomUUID() } })).rejects.toMatchObject({ status: 404 })

  await test.step('with the switch off nothing of it shows, and the rest of the page is as before', async () => {
    await turn(team, false)
    await expect(async () => {
      await page.goto(url(team))
      await expect(page.locator('[data-org-automations], main').first()).toBeVisible()
      await expect(page.getByRole('heading', { name: t('title') })).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    await expect(clientOf(team).call('ticketStarts.list', { params: { orgId: team.orgId }, query: { limit: 50 } })).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
  })
})

test('what fails: a token that may not say whose it is, a server without an answer, and one that is slow', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of 500|Failed to load resource/)
  const team = await withSwitch(await specsTeam(browser, []))
  const { jira } = await shopOf(team, true)
  const line = row(page, jira.name)

  await test.step('a server that answers 500: one sentence and Try again', async () => {
    let isAway = true
    await page.route(`**/orgs/${team.orgId}/ticket-starts*`, (route) => (isAway ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r' } } }) : route.continue()))
    await openShown(page, team, url(team), card(page).getByRole('button', { name: en('cloud.common.retry') }))
    isAway = false
    await card(page).getByRole('button', { name: en('cloud.common.retry') }).click()
    await expect(line).toBeVisible()
    await page.unroute(`**/orgs/${team.orgId}/ticket-starts*`)
  })

  await test.step('Jira does not say whose the token is: the switch stays off, and the reason is there', async () => {
    await order('token', { product: 'cloud', of: 'jira', token: jira.writerToken, person: jira.writer, editor: true, scopes: ['read:jira-work', 'write:jira-work'] })
    await toggle(line, 'assigned').click()
    await expect(card(page).locator('[data-ticket-problem]')).toContainText(t('refused', { name: jira.name }))
    await expect(toggle(line, 'assigned')).not.toBeChecked()
    await expect(toggle(line, 'assigned')).toBeEnabled()
    await order('token', { product: 'cloud', of: 'jira', token: jira.writerToken, person: jira.writer, editor: true, scopes: ['read:jira-work', 'write:jira-work', 'read:jira-user'] })
  })

  await test.step('an answer that takes 5 seconds: pressed three times, it is changed once', async () => {
    let asked = 0
    await page.route(/\/ticket-starts\/[0-9a-f-]+$/, async (route) => {
      if (route.request().method() === 'PATCH') {
        asked++
        await new Promise((resolve) => setTimeout(resolve, 5_000))
      }
      await route.continue()
    })
    await toggle(line, 'assigned').click()
    await expect(toggle(line, 'assigned')).toHaveAttribute('aria-busy', 'true')
    await toggle(line, 'assigned').click()
    await toggle(line, 'mentioned').click()
    await expect(toggle(line, 'assigned')).toBeChecked({ timeout: 15_000 })
    await expect(toggle(line, 'mentioned')).not.toBeChecked()
    expect(asked).toBe(1)
  })

  await test.step('the dialog keeps what was chosen when its save fails', async () => {
    await page.unroute(/\/ticket-starts\/[0-9a-f-]+$/)
    await line.locator('[data-ticket-change]').click()
    await dialog(page).locator('[data-ticket-role="editor"]').uncheck()
    await page.route(/\/ticket-starts\/[0-9a-f-]+$/, (route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r' } } }) : route.continue()))
    await dialog(page).locator('[data-ticket-save]').click()
    await expect(dialog(page).getByRole('alert')).toContainText(en('web.common.unexpectedWithId', { requestId: 'r' }))
    await expect(dialog(page).locator('[data-ticket-role="editor"]')).not.toBeChecked()
    await page.unroute(/\/ticket-starts\/[0-9a-f-]+$/)
    await dialog(page).locator('[data-ticket-save]').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(line.locator('[data-ticket-who]')).toContainText(en('specs.members.role.admin'))
  })
})

const LONG_NAME = `<b>${'Größe ändert sich 😀 '.repeat(9)}</b> \u202Eשלום`.slice(0, 200)
const KINDS = ['jira_cloud', 'jira_datacenter', 'github_issues', 'azure_devops', 'gitlab_issues'] as const
const madeUp = (n: number): TicketStartsProject => ({
  trackerId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  kind: KINDS[n % KINDS.length]!,
  key: `P${n}`,
  name: n % 50 === 1 ? LONG_NAME : `Project ${n}`,
  project: { id: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`, key: `P${n}`, name: n % 50 === 1 ? LONG_NAME : `Shop ${n}` },
  label: { name: n % 50 === 1 ? 'a-label-without-any-place-to-break-it-that-is-long-enough-to-matter-on-a-phone' : 'build-it', on: n % 2 === 0, startedBy: { roles: ['owner'], people: [] } },
  assigned: n % 3 === 0,
  mentioned: n % 4 === 0,
  startedBy: { roles: ['owner', 'admin'], people: [{ userId: `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`, displayName: LONG_NAME }] },
  repository: null,
  account: null,
  missing: n % KINDS.length > 1 ? 'not_supported' : n % 7 === 1 ? 'no_webhook' : null,
  problem: n % 6 === 0 ? 'comment_refused' : null,
  version: 1,
})

for (const look of [{ colorScheme: 'light', width: 1280 }, { colorScheme: 'dark', width: 1440 }, { colorScheme: 'light', width: 390 }, { colorScheme: 'dark', width: 360 }] as const) {
  test(`a thousand projects, ${look.colorScheme}, ${look.width} pixels wide: at once there, found by a search, and nothing sideways${look.width === 1280 ? ' @speed' : ''}`, async ({ page, browser, specsTeam }) => {
    const team = await withSwitch(await specsTeam(browser, []))
    const all = Array.from({ length: 1_000 }, (_, i) => madeUp(i + 1))
    await page.route(`**/orgs/${team.orgId}/ticket-starts?*`, (route) => {
      const { searchParams } = new URL(route.request().url())
      const found = all.filter((p) => !searchParams.get('q') || p.name.includes(searchParams.get('q')!))
      const from = Number(searchParams.get('cursor') ?? 0)
      return route.fulfill({ json: { items: found.slice(from, from + 50), nextCursor: from + 50 < found.length ? String(from + 50) : null, total: found.length, writes: { status: true, questions: true, report: true, version: 1 }, mayChange: true } })
    })
    await page.emulateMedia({ colorScheme: look.colorScheme })
    await page.setViewportSize({ width: look.width, height: look.width < 500 ? 844 : 900 })
    await openShown(page, team, url(team), card(page).getByRole('row').filter({ hasText: 'Project 2 · P2' }))
    await expect(card(page).locator('[data-ticket-who]')).toHaveCount(50)
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await shot(page, `many-${look.colorScheme}-${look.width}`)
    if (look.width < 500) {
      const small = await card(page).locator('button, label:has([role="switch"])').evaluateAll((all) => all.filter((b) => b.getBoundingClientRect().height < 24).map((b) => b.outerHTML.slice(0, 160)))
      expect(small).toEqual([])
    }
    await card(page).getByRole('searchbox').fill('Project 777')
    await expect(card(page).locator('[data-ticket-who]')).toHaveCount(1)
    await card(page).getByRole('searchbox').fill('nothing like this')
    await expect(card(page).getByText(en('web.settings.table.noMatch'))).toBeVisible()
    if (look.width === 1280 && await budgetCounts(page)) {
      const times: number[] = []
      for (let n = 0; n < 10; n++) {
        await page.goto(`/o/${team.orgSlug}/settings/members`)
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
        const link = page.locator(`a[href="${url(team)}"]`).first()
        times.push(await link.evaluate((a, selector) => new Promise<number>((resolve) => {
          const from = performance.now()
          const look = () => (document.querySelectorAll(selector).length >= 50 ? resolve(performance.now() - from) : requestAnimationFrame(look))
          ;(a as HTMLElement).click()
          look()
        }), '[data-ticket-who]'))
      }
      console.log(`[ticket-starts] from the press to fifty lines: ${times.map(Math.round).join(', ')} ms`)
      expect(percentile(times, 95)).toBeLessThan(1_000)
    }
  })
}
