/**
 * Tickets of **GitHub Issues** and **GitLab Issues** (docs/specs/github-gitlab-issues.md) and of **Linear** (DOR-8, docs/specs/linear.md),
 * on the local stack and its made-up ones (`infra/dev/fake-issues.ts`), with the stack's own jobs. What is the same for each tracker is in
 * the tests of Jira (`specs-jira-*.e2e.ts`); here is what is not, once for each of the three:
 *
 * - An Owner is asked where the tickets live, chooses, and is led to the form of that tracker with its guide. They read what
 *   each right is for, connect with a token or an app, and copy the issues. Linear is one of them only while `cloud.ticket_agents` is on.
 * - The webhook is made by hand, with the names of the form there; the secret that Linear thinks of is entered here. A change and a status go both ways, and a token that only
 *   reads is refused at Start.
 * - A whole spec becomes issues, each under the one above it.
 * - Who may not connect is asked nothing.
 * axe on each state, and nothing scrolls sideways at 320 px.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { expectSetInTicket } from './support/item-screen.ts'
import { setFlag } from '../support/admin.ts'
import { copiedIssues, ownGithub, ownGitlab, ownLinear, type Issues } from './support/own-issues.ts'
import { planned, planPath } from './support/planned-spec.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const VIEWER = 'viewer@acme.test'
const TRACKERS = [
  { name: 'GitHub', home: 'github', own: ownGithub, guide: 'connect-github-issues', rights: [['Metadata: Read-only', 'githubMetadata'], ['Issues: Read-only', 'githubIssues'], ['Repository access', 'githubRepositories']] },
  { name: 'GitLab', home: 'gitlab', own: ownGitlab, guide: 'connect-gitlab-issues', rights: [['read_api', 'gitlabApi'], ['Reporter', 'gitlabReporter']] },
  { name: 'Linear', home: 'linear', own: ownLinear, guide: 'connect-linear', rights: [['read', 'linearRead'], ['Team access', 'linearTeams']] },
] as const
const HOMES = ['jira', 'azure_devops', 'github', 'gitlab', 'linear']
const NEXT = { github: 'githubIssues.next', gitlab: 'gitlabIssues.next', linear: 'linear.next' } as const
const w = (tracker: string, key: string, values?: Record<string, string | number>) => en(`specs.trackers.${key}`, { tracker, ...values })
const c = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)

const tab = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, 'SHP')}/settings/tickets`
const field = (page: Page, name: string) => page.locator(`[data-item-field="${name}"]`)
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const line = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)
const there = (issues: Issues, key: string, says: Partial<Awaited<ReturnType<Issues['see']>>>) => expect(async () => expect(await issues.see(key)).toMatchObject(says)).toPass({ timeout: 30_000 })

let on: string[] = []
/** Linear is connected only while its switch is on for the organisation. */
async function mayConnect(team: SpecsTeam, home: string): Promise<void> {
  if (home !== 'linear') return
  on.push(team.orgSlug)
  await setFlag('cloud.ticket_agents', '--enabled', 'true', '--allow-org', team.orgSlug)
}
test.afterEach(async () => {
  for (const slug of on.splice(0)) await setFlag('cloud.ticket_agents', '--remove-allow-org', slug).catch(() => {})
})

async function expectFits(page: Page): Promise<void> {
  await expectNoSeriousViolations(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 720 })
}

for (const { name, home, own, guide, rights } of TRACKERS) {
  test(`${name}: from "Where do your tickets live?" to the copied issues`, async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
    const { id: projectId } = await createProject(team, { name: 'Shop', key: 'SHP' })
    await addProjectMember(team, projectId, VIEWER, 'viewer')
    await mayConnect(team, home)
    const issues = await own()
    const hidden = issues.entered.secret ?? issues.entered.token!
    const paying = await issues.add({ title: 'Paying', type: issues.levels.epic, text: 'Customers pay in the way they know.' })
    const card = await issues.add({ title: 'Pay by card', type: name === 'GitHub' ? 'Task' : 'Issue', parent: paying, status: issues.statuses.doing, priority: 'High', text: 'A customer pays with a card.' })
    await issues.add({ title: 'The total is wrong', labels: ['vouchers'], status: issues.statuses.done })
    const traffic: string[] = []
    page.on('request', request => {
      if (`${request.url()} ${request.postData() ?? ''}`.includes(hidden)) traffic.push(`${request.method()} ${new URL(request.url()).pathname}`)
    })
    const where = page.locator('[data-trackers-where]')

    await test.step('the trackers to choose from, by keyboard too, with what each level becomes', async () => {
      await openShown(page, team, tab(team), page.locator('[data-tracker-connect="jira"]'))
      await expect(where.getByRole('radio')).toHaveCount(home === 'linear' ? 5 : 4)
      await where.locator('[data-where="jira"] input').focus()
      for (let i = 0; i < HOMES.indexOf(home); i++) await page.keyboard.press('ArrowDown')
      await expect(where).toHaveAttribute('data-trackers-where', home)
      await expect(where.locator('dl > div')).toHaveCount(3)
      await expect(where.locator('[data-tracker-guide]')).toHaveAttribute('href', `/guides/${guide}`)
      await expectFits(page)
      const viewer = team.people[VIEWER]!.page
      await openShown(viewer, team, tab(team), viewer.locator('[data-trackers-none]'))
      await expect(viewer.locator('[data-trackers-where], [data-tracker-connect], [data-tracker-add]')).toHaveCount(0)
    })

    await test.step('its form opens at once; the rights in words; connected with a token or an app', async () => {
      await where.locator(`[data-tracker-connect="${home}"]`).click()
      const connect = dialog(page, 'connect')
      await expect(connect.locator(`[data-choice="kind:${issues.kind}"]`)).toBeChecked()
      await expect(connect.locator('[data-connection-rights] [data-right]')).toHaveText(rights.map(([right, key]) => `${right}${c(`right.${key}`)}`))
      await expect(connect.locator('[data-connection-guide]')).toHaveAttribute('href', `/guides/${guide}`)
      await line(page, 'name').fill('Our issues')
      await expect(line(page, 'address')).toHaveCount(home === 'linear' ? 0 : 1)
      for (const [what, value] of Object.entries(issues.entered)) await line(page, what).fill(value)
      await line(page, 'places').fill(issues.place)
      await expectFits(page)
      await page.locator('[data-connection-save]').click()
      const connection = page.locator('[data-connection]')
      await expect(connection).toHaveAttribute('data-connection-state', 'ok')
      await expect(connection.locator('[data-connection-next]')).toHaveText(c(NEXT[home]))
      await expect(connection.locator('[data-connection-finding]')).toHaveCount(0)
      // a reload does not open the form again
      expect(new URL(page.url()).search).toBe('')
      await expectFits(page)
    })

    const copy = page.locator('[data-tracker]')
    await test.step('back on Tickets the connected one is chosen, and its issues are copied', async () => {
      await openShown(page, team, tab(team), page.locator('[data-tracker-add]'))
      await expect(where).toHaveAttribute('data-trackers-where', home)
      await page.locator('[data-tracker-add]').click()
      const add = dialog(page, 'add-trackers')
      await add.locator('[data-tracker-choice]').getByRole('button').click()
      await expect(add.locator('[data-tracker-choice]').getByRole('button')).toHaveText(w(name, 'add.there'))
      await expectNoSeriousViolations(page)
      await add.getByRole('button', { name: w(name, 'add.done') }).click()
      await expect(copy).toHaveAttribute('data-tracker-phase', 'ready', { timeout: 45_000 })
      await expect(copy.locator('[data-tracker-tickets]')).toHaveText(w(name, 'tickets_other', { number: '3' }))
      await expect(where).toHaveCount(0)
      await expect(copy.getByRole('link', { name: issues.project.name }).first()).toHaveAttribute('href', issues.project.page)
      await expectFits(page)
    })

    await test.step('what the tickets become: each type and status by its name there', async () => {
      await page.locator('[data-tracker-mapping-link]').click()
      const becomes = (what: string) => page.getByRole('combobox', { name: w(name, 'mapping.becomesOf', { name: what }), exact: true })
      await expect(becomes(issues.statuses.doing)).toHaveValue('in_progress')
      await expect(becomes(issues.statuses.done)).toHaveValue('done')
      await expect(page.locator('main')).not.toContainText(/Jira|Azure/)
      await expectFits(page)
    })

    await reloadShown(page, team, page.locator('main'))
    expect((await issues.see(card)).parent).toBe(paying)
    expect(traffic).toEqual([`POST /api/v1/orgs/${team.orgId}/knowledge-connections`])
    expect(await page.content()).not.toContain(hidden)
    expect(await browserStorageText(page)).not.toContain(hidden)
  })

  test(`${name}: a webhook made by hand, a change comes at once, and a status goes there after Start`, async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    await mayConnect(team, home)
    const issues = await own()
    const card = await issues.add({ title: 'Pay by card', status: issues.statuses.ready, priority: 'High', text: 'A customer pays with a card.' })
    const { id: projectId } = await createProject(team, { name: 'Shop', key: 'SHP' })
    const { key } = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId }, body: { title: 'My words', status: 'ready' } }, { idempotencyKey: randomUUID() })
    await clientOf(team).call('specs.workItems.addLink', { params: { orgId: team.orgId, key }, body: { kind: 'external', url: issues.page(card), title: card } })
    const trackerId = await copiedIssues(team, projectId, issues, 1)
    await clientOf(team).call('specs.trackerSync.update', { params: { orgId: team.orgId, trackerId }, body: { on: true, owners: { status: 'nexgile' } } })
    const settings = `${tab(team)}?sync=${trackerId}`
    const item = specsPaths.item(team.orgSlug, 'SHP', key)

    await test.step('made by hand: the address, the secret and the events stand there once, in the words of its form; the secret of Linear is entered', async () => {
      await openShown(page, team, settings, page.locator('[data-sync-webhook="none"]'))
      // the key of a person at Linear may be the one of an administrator, who can make it from here
      await expect(page.locator('[data-sync-webhook-action="nexgile"]')).toHaveCount(home === 'linear' ? 1 : 0)
      await page.locator('[data-sync-webhook-action="person"]').click()
      const told = (what: string) => page.locator(`[data-told="${what}"] dd`).first().innerText()
      const [url, secret] = [await told('url'), home === 'linear' ? '' : await told('secret')]
      expect(url).toContain(`/api/v1/webhooks/${home === 'linear' ? home : `${home}-issues`}/`)
      await expect(page.locator('[data-told="events"]')).toContainText({ GitHub: 'Issues, Issue comments, Sub issues', GitLab: 'Work item events', Linear: 'Issues, Comments' }[name])
      await expect(page.locator('[data-mapping-section="webhook"]')).not.toContainText(/Jira|Azure/)
      await expectFits(page)
      const made = await issues.hook({ url, secret })
      if (home !== 'linear') return
      await expect(page.locator('[data-told="team"]')).toContainText(issues.place)
      await expect(page.locator('[data-sync-webhook="secret_needed"]')).toBeVisible()
      const signs = page.locator('[data-sync-webhook-sign] input')
      await signs.fill('too short')
      await page.keyboard.press('Enter')
      await expect(signs).toBeFocused()
      await expect(signs).toHaveAttribute('aria-invalid', 'true')
      await expectFits(page)
      await signs.fill(made)
      await page.locator('[data-sync-webhook-action="secret"]').click()
      await expect(page.locator('[data-sync-webhook="silent"]')).toBeVisible()
      await expect(page.locator('[data-sync-notice]')).toHaveText(w(name, 'sync.webhook.secretSaved'))
      await expect(page.locator('[data-sync-webhook-sign], [data-told]')).toHaveCount(0)
      expect(await page.content()).not.toContain(made)
    })

    await test.step('a change there is on the open page within seconds', async () => {
      await openShown(page, team, item, page.locator('[data-item-ticket]'))
      await expect(page.locator('[data-item-title]')).toHaveText('Pay by card')
      await expect(page.locator('[data-item-ticket] [data-ticket-link]')).toHaveAttribute('href', issues.page(card))
      const whereItIsSet = en('specs.workItems.ticket.setInJira', { tracker: name, key: card })
      await expectSetInTicket(page, 'priority', { value: 'high', shown: en('specs.workItems.priority.high') }, whereItIsSet)
      await issues.change(card, { title: 'Mit Karte bezahlen 💳' })
      await expect(page.locator('[data-item-title]')).toHaveText('Mit Karte bezahlen 💳', { timeout: 30_000 })
      // the history says whose ticket it was: the key of an issue in Linear looks like one of Jira
      await reloadShown(page, team, page.locator('[data-item-ticket]'))
      await expect(page.locator('[data-item-event="title"][data-item-event-source="tracker"]').first()).toContainText(en('specs.workItems.source.ticket', { tracker: name, key: card }))
      await expectSetInTicket(page, 'priority', { value: 'high', shown: en('specs.workItems.priority.high') }, whereItIsSet)
      await expectFits(page)
      await openShown(page, team, settings, page.locator('[data-sync-webhook="heard"]'))
    })

    await test.step('Start: a token that only reads is refused at its field, one that may write is taken', async () => {
      team.owner.consoleGuard.allow(/status of 400/)
      await page.locator('[data-sync-sending-action="start"]').click()
      const start = dialog(page, 'start-sending')
      if (home === 'linear') await start.locator('[data-choice="proof:token"]').check()
      await line(page, 'token').fill(issues.tokens.reader)
      await start.locator('[data-sync-start-confirm]').click()
      await expect(line(page, 'token')).toHaveAttribute('aria-invalid', 'true')
      await expect(line(page, 'token')).toBeFocused()
      await expectFits(page)
      await line(page, 'token').fill(issues.tokens.writer)
      await page.keyboard.press('Enter')
      await expect(page.locator('[data-sync-notice]')).toHaveText(w(name, 'sync.sending.started'))
    })

    await test.step('a status chosen here is there; one changed there is put right, and a comment says so', async () => {
      await openShown(page, team, item, page.locator('[data-item-ticket-sends="yes"]'))
      await field(page, 'status').selectOption('in_progress')
      await there(issues, card, { status: issues.statuses.doing, open: true })
      await field(page, 'status').selectOption('done')
      await there(issues, card, { status: issues.statuses.done, open: false })
      await issues.change(card, { status: issues.statuses.ready })
      await there(issues, card, { status: issues.statuses.done, open: false })
      await expect(async () => expect((await issues.see(card)).comments.join('\n')).toContain('Nexgile')).toPass({ timeout: 30_000 })
      await expectNoSeriousViolations(page)
    })
  })

  test(`${name}: a whole spec becomes issues, each under the one above it`, async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const team = await specsTeam(browser, [])
    const target = await planned(team, {}, 'BSK', 'tasks')
    await mayConnect(team, home)
    const issues = await own()
    const trackerId = await copiedIssues(team, target.project.id, issues, 0)
    await clientOf(team).call('specs.trackerSync.update', { params: { orgId: team.orgId, trackerId }, body: { on: true, owners: { title: 'nexgile' } } })
    await clientOf(team).call('specs.trackerSending.start', { params: { orgId: team.orgId, trackerId }, body: { credential: { token: issues.tokens.writer } } })
    await openShown(page, team, planPath(team, target), page.locator('[data-plan-tickets-go]'))
    const chosen = (level: string) => page.locator(`[data-plan-tickets-field="${level}"] option:checked`)
    await expect(chosen('story')).toHaveText(issues.levels.story)
    await expect(chosen('task')).toHaveText(issues.levels.task)
    await expectFits(page)
    await page.locator('[data-plan-tickets-go]').click()
    await expect(page.locator('[data-plan-tickets-there="6"]')).toBeVisible({ timeout: 60_000 })
    const keyOf = async (at: string) => (await page.locator(at).locator('[data-ticket-link]').getAttribute('data-ticket-link'))!
    const [epic, story, task] = [await keyOf('.plan-epic'), await keyOf('[data-plan-story="2"] .plan-story'), await keyOf('[data-plan-task="3"]')]
    await expect(page.locator('.plan-epic [data-ticket-link]')).toHaveAttribute('href', issues.page(epic))
    expect(await issues.see(epic)).toMatchObject({ title: target.spec.title, parent: null })
    expect(await issues.see(story)).toMatchObject({ title: 'Prices are checked again', type: issues.levels.story, parent: epic })
    expect(await issues.see(task)).toMatchObject({ title: 'Say when a price has changed', type: issues.levels.task, parent: story })
    await expect(page.locator('[data-plan-tickets]')).not.toContainText(/Jira|Azure/)
    await expectFits(page)
  })
}
